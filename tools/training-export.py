#!/usr/bin/env python3
"""Export WhatsApp chat history from WAHA for training-data collection.

Read-only towards WhatsApp: lists chats and reads their message history via the
WAHA API. Media files are NOT downloaded (type, filename and caption only).

Run where the WAHA API is reachable (on the VPS: http://127.0.0.1:3010/api).

Usage:
  python3 tools/training-export.py --out /tmp/eg-training-export
  python3 tools/training-export.py --out ./raw --api http://127.0.0.1:3010/api

Writes:
  <out>/chats.json       raw chat list as returned by WAHA
  <out>/messages.jsonl   one normalised message per line (append-free; overwritten)
  <out>/meta.json        counts, timing and any per-chat errors
"""
import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed


def load_key(explicit, env_path):
    if explicit:
        return explicit
    if os.environ.get('WAHA_API_KEY'):
        return os.environ['WAHA_API_KEY'].strip()
    if env_path and os.path.exists(env_path):
        for line in open(env_path, encoding='utf-8', errors='replace'):
            if line.startswith('WAHA_API_KEY='):
                return line.split('=', 1)[1].strip()
    raise SystemExit('WAHA_API_KEY not found (use --key, env, or --env-file)')


def api_get(url, key, timeout=180):
    req = urllib.request.Request(url, headers={'X-Api-Key': key, 'Accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode('utf-8'))


def chat_id_of(c):
    cid = c.get('id')
    if isinstance(cid, dict):
        return cid.get('_serialized') or ''
    return str(cid or '')


def norm_message(m, chat_id, chat_name, is_group):
    """Normalise one WAHA message (WEBJS shape) to a compact training row."""
    d = m.get('_data') if isinstance(m.get('_data'), dict) else {}
    typ = d.get('type') or m.get('type') or ''
    ts = m.get('timestamp') or d.get('t') or 0
    if ts and ts > 1e12:  # tolerate ms
        ts = int(ts // 1000)
    body = m.get('body')
    if body is None:
        body = d.get('body')
    caption = d.get('caption') or ''
    filename = d.get('filename') or ''
    quoted = None
    q = d.get('quotedMsg') or m.get('quotedMsg')
    if isinstance(q, dict):
        quoted = {
            'id': q.get('id'),
            'body': str(q.get('body') or '')[:400],
            'type': q.get('type') or '',
        }
    mid = m.get('id')
    if isinstance(mid, dict):
        mid = mid.get('_serialized') or ''
    return {
        'chat_id': chat_id,
        'chat_name': chat_name,
        'is_group': bool(is_group),
        'id': str(mid or ''),
        'ts': int(ts or 0),
        'from_me': bool(m.get('fromMe', d.get('fromMe'))),
        'source': m.get('source') or '',
        'type': typ,
        'body': body if isinstance(body, str) else '',
        'caption': caption if isinstance(caption, str) else '',
        'filename': filename if isinstance(filename, str) else '',
        'has_media': bool(m.get('hasMedia')),
        'quoted': quoted,
    }


def fetch_messages(api, key, chat, page=5000, timeout=180):
    cid = chat_id_of(chat)
    q = urllib.parse.quote(cid, safe='')
    rows = []
    seen = set()
    offset = 0

    def mid(m):
        i = m.get('id')
        if isinstance(i, dict):
            i = i.get('_serialized') or i.get('id') or ''
        return str(i or '')

    while True:
        url = (f'{api}/default/chats/{q}/messages'
               f'?limit={page}&offset={offset}&downloadMedia=false')
        data = api_get(url, key, timeout=timeout)
        if not isinstance(data, list):
            raise RuntimeError(f'unexpected response for {cid}: {str(data)[:160]}')
        fresh = 0
        for m in data:
            k = mid(m)
            if k and k in seen:
                continue
            if k:
                seen.add(k)
            rows.append(m)
            fresh += 1
        if len(data) < page or fresh == 0:
            break
        offset += page
        if offset > 200000:  # safety stop; ~200k messages in one chat
            break
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default='/tmp/eg-training-export')
    ap.add_argument('--api', default='http://127.0.0.1:3010/api')
    ap.add_argument('--key', default='')
    ap.add_argument('--env-file', default='/srv/endow-assistant/.env')
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument('--chat-limit', type=int, default=5000)
    ap.add_argument('--page', type=int, default=500, help='messages per API page')
    ap.add_argument('--timeout', type=int, default=180, help='seconds per API call')
    ap.add_argument('--only', default='', help='export only chats whose id contains this')
    args = ap.parse_args()

    key = load_key(args.key, args.env_file)
    os.makedirs(args.out, exist_ok=True)

    t0 = time.time()
    chats = api_get(f'{args.api}/default/chats?limit={args.chat_limit}', key)
    if not isinstance(chats, list):
        raise SystemExit(f'unexpected chats response: {str(chats)[:200]}')
    chat_ids = {chat_id_of(c) for c in chats}
    chats = [c for c in chats if chat_id_of(c)]
    if args.only:
        chats = [c for c in chats if args.only in chat_id_of(c)]
    chats = sorted(chats, key=lambda c: str(c.get('name') or ''))
    with open(os.path.join(args.out, 'chats.json'), 'w', encoding='utf-8') as f:
        json.dump(chats, f, ensure_ascii=False)

    # Deduplicate: the same contact can appear under both @c.us and @lid.
    seen_ids = set()
    uniq = []
    for c in chats:
        cid = chat_id_of(c)
        if cid in seen_ids:
            continue
        seen_ids.add(cid)
        uniq.append(c)
    print(f'chats: {len(chats)} (unique ids {len(uniq)}), exporting {len(uniq)} '
          f'with {args.workers} workers', flush=True)

    def work(c):
        cid = chat_id_of(c)
        name = (c.get('name') or '').strip()
        raw = fetch_messages(args.api, key, c, page=args.page, timeout=args.timeout)
        return c, raw

    errors = []
    total_msgs = 0
    done = 0
    t_start = time.time()
    with open(os.path.join(args.out, 'messages.jsonl'), 'w', encoding='utf-8') as out:
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            futs = {pool.submit(work, c): c for c in uniq}
            for fut in as_completed(futs):
                c = futs[fut]
                cid = chat_id_of(c)
                name = (c.get('name') or '').strip()
                is_group = bool(c.get('isGroup'))
                try:
                    _, raw = fut.result()
                except Exception as e:  # keep going; record the failure
                    errors.append({'chat_id': cid, 'chat_name': name, 'error': repr(e)})
                    print(f'  ERROR {name[:30]!r} {cid}: {e}', flush=True)
                    done += 1
                    continue
                for m in raw:
                    out.write(json.dumps(norm_message(m, cid, name, is_group),
                                         ensure_ascii=False) + '\n')
                total_msgs += len(raw)
                done += 1
                if done % 25 == 0 or done == len(uniq):
                    print(f'  {done}/{len(uniq)} chats, {total_msgs} messages, '
                          f'{time.time() - t_start:.0f}s', flush=True)

    meta = {
        'exported_at_utc': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
        'api': args.api,
        'chats_listed': len(chats),
        'chats_exported': len(uniq),
        'messages': total_msgs,
        'errors': errors,
        'seconds': round(time.time() - t0, 1),
    }
    with open(os.path.join(args.out, 'meta.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, indent=2, ensure_ascii=False)

    print(json.dumps({k: v for k, v in meta.items() if k != 'errors'}, ensure_ascii=False))
    if errors:
        print(f'{len(errors)} chat(s) failed; see meta.json')
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
