## Summary

<!-- Describe what this PR changes and why. -->

## Related Issue

<!-- Fixes # -->

## Checklist

- [ ] Keeps REPORADAR local-first (no mandatory paid APIs or cloud lock-in)
- [ ] Preserves read-only safety for external repositories (never executes untrusted code)
- [ ] No secrets, tokens, or `.env` files committed
- [ ] Added or updated relevant tests
- [ ] Verified backend: `pytest -v`
- [ ] Verified frontend: `npm test` and `npm run build`
- [ ] Updated `README.md` / `CHANGELOG.md` if behavior or endpoints changed
