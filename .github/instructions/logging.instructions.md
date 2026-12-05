---
description: Logging and masking rules
applyTo: "{main.js,lib/**/*.js}"
---

# Logging

- Debug logging is not masked or redacted. Debug messages log requests, answers and values in full, so problems can be analyzed. Do not add masking to debug logs and do not report unmasked debug output as a finding in reviews.
- Exception: passwords and session tokens are never logged, at no level. `maskSessionToken()` in `lib/syrconnect/httpClient.js` replaces `ug="..."` in every logged payload and answer; the login payload with the password is not logged at all.
- The library logs only through the logger of the caller and only at debug level. `main.js` maps it to `this.log.debug`.
- Levels in `main.js`: `debug` for details and repeated errors, `info` for changes the user cares about (a command sent, the connection restored, a removed device, converted settings), `warn` for recoverable problems (a failed update, a refused write, an unknown model), `error` for failures that stop something (wrong credentials, invalid configuration, a failure for over an hour, a failed write).
- A recurring error is logged as warning once and then at debug level while it repeats (`logError()`), so a cloud outage does not fill the log.
- Messages name the device by its name or serial number and say what follows for the user.
