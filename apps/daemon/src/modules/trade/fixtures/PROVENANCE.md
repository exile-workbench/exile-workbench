# Provenance of the trade module fixtures

- `my-account.html`: hand-built for S16 AC26, not recorded. No recorded `/my-account` page exists in
  this repo or the pricer's probes. It follows the pricer's rule (its service-surface notes):
  the session's account is the first `view-profile/<slug>` link, slug `^[^\s#/]{1,32}-\d{4}$`, read as
  `name#NNNN`. The second link is there so a test proves only the first one counts. The live page
  shape is not verified: the user's first overlay start proves it by its log line.
