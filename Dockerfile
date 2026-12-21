# ============================================================================
#  Endow Global Education — n8n image with the shared library baked in.
#
#  Build:  docker build -t eg-n8n .
#  Then set `image: eg-n8n` on both `n8n` and `n8n-worker` in compose.
#  Build the workflows with `npm run build:external` so each Code node emits
#  require('/opt/eg-lib/<module>.cjs') instead of an inlined copy.
# ============================================================================
FROM docker.n8n.io/n8nio/n8n:3.4.1

USER root
COPY lib/ /opt/eg-lib/
RUN chown -R node:node /opt/eg-lib
USER node

# n8n only exposes `require` for allow-listed modules. The directory form works
# on current n8n; if the image rejects it, set this to `*` (the container is the
# trust boundary in that case).
ENV NODE_FUNCTION_ALLOW_EXTERNAL=/opt/eg-lib
ENV EG_LIB_PATH=/opt/eg-lib
