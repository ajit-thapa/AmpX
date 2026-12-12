# AmpX TV board (`custom:ampx-tv`)

A full-screen Aura Domu family dashboard for a television. AmpX loads the card on every dashboard, so no manual resource is needed.

## Layout (1920 x 1080)

| Left | Middle | Right |
|---|---|---|
| Weather + 5-day forecast | Flip clock + greeting | Nepali patro: date, tithi, Kathmandu clock, season |
| Kid habits: chores, stars, reward, quote of the day | SL7: battery ring, range, warnings | Bins, calendar agenda, reminders, shopping |
| | Energy: live power and today's kWh | |

Day or night theme follows `sun.sun`. When the page URL contains `?saver=1` the card switches to screensaver mode: dark glass, less small print, a slow few-pixel drift, and half brightness from 22:00 to 06:00.

## Add the card

Make a panel view (one card, full width) and add:

```yaml
type: custom:ampx-tv
name: My Family
```

## Options

Everything below is optional. Nested groups merge key by key, so you only list what differs.

```yaml
type: custom:ampx-tv
name: My Family            # greeting
use24h: true
weather: weather.home
cheap: 15                  # c/kWh import shown green at or below
dear: 40                   # c/kWh import shown red at or above
cals: [calendar.family, calendar.home, calendar.work, calendar.australia_nsw]
car: sl7                   # prefix of the car entities (sensor.sl7_battery_level, ...)
e:                         # energy sensors (W for power, kWh for totals, % for soc/ss/sc)
  pv: sensor.neoess_pv_power
  house: sensor.neoess_house_consumption
  home: sensor.house_load_excl_ev
  bat: sensor.neoess_battery_power      # negative = charging
  soc: sensor.neoess_battery_percentage
  ev: sensor.tesla_wall_connector_total_power   # kW
  ss: sensor.neoess_self_sufficiency
  sc: sensor.neoess_self_consumption
  pvT: sensor.neoess_pv_generated_today
  useT: sensor.neoess_consumed_today
  impT: sensor.neoess_grid_import_today
  expT: sensor.neoess_feed_in_today
  bcT: sensor.neoess_battery_charged_today
  bdT: sensor.neoess_battery_discharged_today
  rate: sensor.ampx_import_rate
  ses: sensor.tesla_wall_connector_session_energy
kid:
  list: todo.kid_chores
  stars: counter.kid_stars
  goal: input_number.kid_star_goal
  reward: input_text.kid_reward
  name: input_text.kid_name
  streak: counter.kid_streak      # +1 at 04:55 when every chore was done, else reset
  avatar: input_text.kid_avatar   # emoji shown before the name
lists:
  rem: todo.reminders
  shop: todo.shopping_list
photos: media-source://synology_dsm   # optional: folder or album for screensaver photos
photo_minutes: 30          # how often the photo changes
photos_everywhere: false   # true: use the photos on the day dashboard too, not only the screensaver
bins:                      # [sensor, label, colour]; sensor needs daysTo, next_date, type attributes
  - [sensor.red_bin, Red, "#d9483b"]
  - [sensor.yellow_bin, Yellow, "#f2c230"]
  - [sensor.green_bin, Green, "#3fa34d"]
```

Grid power is worked out as house − solar − battery, so no grid sensor is needed.

## Background and photos

Without `photos` the background is a blurred Nepal landscape of the day (Wikimedia Commons, credit shown bottom left).

Synology Photos: add the **Synology DSM** integration in Home Assistant, then open Media > Synology DSM, browse to the album and copy its id from the address bar (it starts with `media-source://synology_dsm/`). Put it in `photos:`. Any other media source works the same way (Immich, local media).

## Kid habits

1. Create a Local To-do list (for example **Kid Chores**) and add chores. Emojis are picked from the chore name (teeth, bed, toys, veggies, book, table and more).
2. Helpers: a counter for stars (min 0), an input_number for the goal, input_text for the reward and the child's name.
3. Two automations: add a star for each chore ticked off, and mark every chore as not done at 05:00.
4. To give the reward, reset the counter to 0.

## TV launcher and screensaver (Android TV)

`tv/launcher/` is a tiny Android app (no Gradle) that replaces the TV home screen with the dashboard and registers a screensaver (DreamService) that opens the same view with `?saver=1`.

1. Edit `src/dev/ajit/halauncher/Config.java`: `HA_URL`, `HA_PATH` (your view), and `HA_TOKEN` (a long-lived access token from your HA profile). Do not commit a real token.
2. Build on Debian/Ubuntu with `aapt`, `javac`, `dalvik-exchange`, `zipalign`, `apksigner` and Android platform 23 installed: `./build.sh`. It makes a debug key the first time.
3. Install: `adb install -r HaHome.apk`, then set it as home and screensaver:

```sh
adb shell cmd package set-home-activity dev.ajit.halauncher/.MainActivity
adb shell settings put secure screensaver_components dev.ajit.halauncher/.HaDream
adb shell settings put secure screensaver_enabled 1
```

Remote: D-pad Down opens the apps tray, Down again opens the full TV launcher; hold OK on an app to move it.
