# Howto publish a new version:

```bash
npm version 1.2.3           # update package.json and create tag
git push --follow-tags      # push the new tag and trigger the workflow
```