# Provenance of the trade module fixtures

- `my-account.html`: hand-built, not recorded. The session's account is the first `view-profile/<slug>` link, slug
  `^[^\s#/]{1,32}-\d{4}$`, read as `name#NNNN`. The second link is there so a test proves only the first one counts.
