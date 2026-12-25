# Random-mode guard fix (approved by Kai, 2026-12-24)

**Bug (Bittle X, 8088, 19:29:59):** banner `G` → guard sent `gb`; setup `z` toggled random mode ON (`Z`) within 500 ms; the guard's one shared 500 ms throttle dropped the `Z`, so random mode stayed on. The BLE writer also timed out on the setup `z` ("Token timeout: z"): it waits for `z`, the robot answers `Z` when turning random mode on.

**Fix**
1. `lineActionDue(lastAt, action, now, ms)` in `robot-profiles.js`: one throttle per action (gyroOff, randomOff). `index.html` keeps `{}` of last times instead of one number. Test: `G` then `Z` at the same instant → both answered; a second `Z` within 500 ms → not.
2. `waitForToken` accepts a list of tokens; `frameToken`'s echo for `z` is `z` or `Z` (`echoTokens`). Test: a `z` frame resolves on `Z`; other tokens unchanged.
3. Hardware check (Kai): Bittle X boots with random off → connect → console shows "Random mode came on; sent z", serial ends in `z`, no random tricks. Merge only after that.
