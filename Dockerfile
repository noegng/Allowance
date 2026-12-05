# Read-only demo stack on Aevum testnet: dashboard + x402 facilitator + x402 supplier server.
#   docker build -t allowance . && docker run --rm -p 8080:8080 -p 4020:4020 -p 4021:4021 allowance
# The agent (Claude API key, session key) runs on your machine: see README, "Run the agent".
FROM node:22-alpine
WORKDIR /app
COPY deployments ./deployments
COPY sdk/package.json sdk/userop.mjs ./sdk/
COPY x402/package.json x402/*.mjs ./x402/
COPY web/package.json web/server.mjs web/scanner.mjs web/trial.mjs ./web/
COPY web/public ./web/public
COPY agent/bench/results ./agent/bench/results
COPY docker/start.mjs ./docker/start.mjs
RUN cd sdk && npm install --omit=dev --no-audit --no-fund \
 && cd ../x402 && npm install --omit=dev --no-audit --no-fund \
 && cd ../web && npm install --omit=dev --no-audit --no-fund
EXPOSE 8080 4020 4021
CMD ["node", "docker/start.mjs"]
