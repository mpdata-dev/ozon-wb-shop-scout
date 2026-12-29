.PHONY: ci
ci:
	npm ci
	npm run typecheck
	npm test
	npm run build
	tmp=$$(mktemp -d); \
	SHOP_SCOUT_HOME="$$tmp" node dist/cli.js demo --no-open --port 5599 & pid=$$!; \
	trap 'kill $$pid; rm -rf "$$tmp"' EXIT; \
	curl -sf --retry 10 --retry-delay 1 --retry-connrefused http://127.0.0.1:5599/api/overview | grep -q '"demo":true'
