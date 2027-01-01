# Changelog

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The cache token in `package.json` (`cacheToken`) identifies a deployed build; it is
kept in lockstep with `index.html`, `sw.js` and `serviceworker.js` by
`npm run version:bump` and enforced by a contract test.

## [Unreleased]

### Added

- **Realistic guests** (Show → Club, or VR Crowd): 3 or 6 optional Microsoft Rocketbox people (MIT) join the dance floor in every venue.
  Personal, off by default.
- **Paradiso dancer count**: the Gashouder-style slider and VR Dancer Count page now work in Paradiso, from 0 up to 80.
- Paradiso people stand out from the dim hall (stronger outline light and a little fill); they looked see-through.
- **Paradiso Amsterdam venue** (`?venue=paradiso` or the splash **Venue** selector): a recreation of the main hall from its published 1:100 floor plan
  and G.B. Salm's 1879 drawings, with both horseshoe galleries, cast-iron columns, the wooden barrel vault, original stained glass in the three apse windows,
  the stage, rear bar and FOH. You can walk out of the hall into the 1879 entrance vestibule, up its stairs to both galleries and through the front doors
  onto the Weteringschans. Spectators and walkers from the character cast are spread over the floor, galleries and entrance. Five lighting identities,
  VR and desktop viewpoints, a desktop spectator camera, its own room acoustics, per-tier crowd and separate multiplayer rooms. See `docs/paradiso/`.
  Club programs keep the hall dark (Architectural lights it); steps at both ends lead onto the stage, and the lighting truss spans the dance floor.
  Twenty-four beat-chased floor spots light the dance floor, and Paradiso Classic is programmed as a five-act set (arrival, pulse, climb, drop,
  afterglow) with strobe accents at the peaks. Lasers and spots never share a scene. Paradiso offers floor-spot controls instead of the LED wall
  and has no laser sheet (the hall is too small).
  Floor spots light the haze and the people under them, drifting haze streaks every beam, and strobes hit from the truss instead of
  whiting out the hall. The stage pars above the DJ throw beams and go dark with the rest of the spot rig.
  Not tested on a physical headset.

### Changed

- The laser canopy has three towers in NOCTURNE and Paradiso instead of five (Gashouder keeps five).

### Fixed

- Walking people (walkers, the mingler, remote guests and the mirror reflection) no longer slide: each walk clip plays at the speed its
  feet actually cover, measured from the skeleton, instead of an assumed 1.4 m/s. In the detailed character style the five Paradiso
  walkers had no walk clip at all and glided with their legs still; they have one now.
- The "Self-service water" and "Room feedback" panels were painted upside down in every venue.

### Security

- The multiplayer relay now enforces a browser `Origin` allow-list, a room cap (now 8 guests),
  a 16 KB frame limit, per-connection rate limits with flood disconnects, an emoji
  allow-list, sanitised names and http(s)-only shared music URLs (requires a relay redeploy).
- First-party code no longer builds DOM from HTML strings; a contract test forbids it.

### Removed

- **The NOCTURNE logo and the set DJ's name on the LED wall.** The marquee pattern was unreadable on the 21x10 grid and is gone, along with its
  three show looks (which are back on the aurora, ripple and breathing patterns they used before). The booth DJ still follows the set's gender when
  the name makes that certain.

### Fixed

- **The bartender's arms no longer cross, and her hands sit naturally.** Her hand targets were fixed points in the room, so whenever she turned (surveying the
  room, polishing, wiping, talking to the regular) her right hand ended up on her left side: crossed arms, with both palms edge-on. Everything is now placed in her own frame
  (right hand to her right, left to her left), palms rest flat on the counter or face each other around the glass, she turns at a human pace and settles into each job instead of jumping
  to it, and when serving the left hand rests beside the glass instead of on it. A test fails if her right hand is ever to the left of her left.
- **Dancers no longer reset or skip a few frames together.** When the kick dropped out or came back, every dancer changed move on the same frame, and starting that many
  clips at once (each builds an animatable per bone) was a visible hitch. Each dancer now follows the change after their own short reaction time, at most two clips start in one frame,
  and a tempo error is caught up by a faster or slower dance instead of a jump to the new position (a jump only happens past nearly a full beat).
- **A saved Resident episode no longer fails with a CORS error once its link has lapsed.** A Podbean storage link copied from a browser (`sNNN.podbean.com/pb/…?pbss=`) is signed
  and expires within hours; the expired link is refused without CORS headers, so the set never started. Playing such a link now swaps in the Resident feed's stable link for the same
  episode, and tries the link as saved if the feed does not list it.
- **A collapsed or minimised window no longer floods the console with incomplete-framebuffer errors.** The render loop now waits while the canvas has no size.
- **Walking, you no longer see the back of your character's face, and looking down no longer shows the inside of the torso.** The character's eyes sit a few centimetres
  in front of its neck, but its body was placed straight under the camera, which put the camera inside the chest, and a walking head sway then flipped the "head hidden"
  check. The character's eyes are now locked to the camera's position every frame (the head is shown or hidden by the distance to its eyes), so you look out of its head.
- **Your character no longer stays on the couch when you walk away.** Standing up when you left a seat was part of the old body's update, which stops running while your
  character is your body, so the seat was never released: your body stayed seated on the couch while you walked around (invisible to you, and missing from the mirror).
  Leaving the seat's spot now stands you up whichever body is drawn.
- **The crowd's faces and arms are back.** Rebuilding the crowd's dances ran the avatar optimizer a second time, and it halves every character's triangles on each run (about
  3,200 down to 800 each), which took the faces and thickened arms in some poses. The people are restored to full detail, the optimizer now only simplifies a character that
  is still above its target size, and a test fails if a crowd person drops under 2,400 triangles.
- **Sitting on the couch is a real sit.** Your character (and everyone else's view of you) used the bar-stool posture on the couch: a squat 48 cm above the cushion with
  arms out in front. Low seats (the couch, the toilets) now have their own seated clip with the pelvis on the cushion, thighs level and hands on the thighs, chosen from the
  seat height (`seatH`, sent to the relay: **redeploy the relay**; an older relay shows the stool posture). Your own head is also drawn whenever the camera is outside it, so a
  seated sitter is no longer headless, and the mirror's list is refreshed when your character is rebuilt.
- **Expanded model credits no longer cover the camera controls on a phone.** The plate grew up over the "Go to" button; on narrow screens it is now a full-width
  sheet above the control row, scrolling inside if the list is long.
- **The first trigger pull from the idle hand now clicks in VR.** Babylon only gave the "active" controller a pointer, so the other hand's first pull was spent
  waking it up. Both hands now have a live pointer, and a drag (seek bar, desk fader) belongs to the pointer that started it, so the idle hand cannot steer or end it.
- **Desktop reflections no longer get 50% stronger after a VR visit.** The club started at 0.4 and returned from VR at 0.6 (two sources of truth); both now read
  `vrSettings.desktop.environmentIntensity` (0.4, the look players already knew).
- **The street's lane lines and crosswalks no longer flicker.** The baked road paint lay exactly on the asphalt (both at the same height), so the two depth-fought, worse with
  distance: the kerb line broke into dashes and crosswalk stripes came and went. The paint now has a hardware depth bias. Measured with the show pinned, 1 mm of
  camera movement changed 15.9k pixels of the mid-distance road before and about 1k after (-94%); far view 4.4k -> 0.6k (-87%).
- **About 2,200 invisible animations ran every frame.** Babylon's glTF loader starts the first clip of every character file on its source skeleton, even in
  a container nothing draws, and it looped there for ever (17 files, 2,654 active animatables where about 470 belong to visible people). Source clips are
  now stopped when a file loads. Measured in one session on a desktop CPU: `scene.animate()` 11.8 ms -> 1.4-1.6 ms per call. A Quest CPU is slower, so
  the saving there should be larger; not yet measured on a headset.

### Changed

- **Three more effects on the desk's FX panel: phaser, noise sweep and gater.** All eight knobs now fit on ONE panel (the knobs are smaller, about 4 cm across; the label and setting sit
  under each dial). The gater chops in eighth notes of the track's tempo and the noise sweep is a rising band of noise. Both are heard through the PA and leave the light show's
  analyser untouched. Levels were set by ear on desktop only. (A distortion and a bit crusher were tried and removed.)
- **Reach in and squeeze a knob or the fader (VR).** Bring a hand within a few centimetres of a knob or the crossfader cap and it lights up and the controller ticks; squeeze to take hold and
  twist your wrist to turn it (one to one; the trigger as well is fine control), or slide your hand along the slot for the fader. Let go of the squeeze to let go. A / X with a hand on a
  control resets it. The ray still works for anything out of reach. Not yet tried on a headset.
- **Your hand is on the knob or the fader while you hold it.** In VR the virtual hand used to hover wherever the ray started, in front of the control. While a knob or the crossfader is held
  the hand now goes onto it (easing on and off), with the palm resting on the cap and the wrist twist still turning the knob. Other guests and the mirror see it too.
- **When a stream fails, the club's own set plays instead of silence.** If a saved set cannot start, or a live stream drops and cannot be reconnected, the club's own
  house set takes over with a short notice; the saved set stays in Music. It does not step in for a blocked autoplay, in someone else's room or when nothing is saved.
- **The XFADE crossfader has a much shorter throw.** About 9 cm instead of 22 (roughly a quarter of its old travel), with a wider end stop (the last 8% snaps to cut or full), so
  one flick goes from cut to full and back for a quick mute. The button is narrower and CLEAR FX takes the space.
- **Your own body is the character in the mirror.** Looking down used to show a different person (the club's default dancer body) from the one in the restroom mirror. Now the
  character you chose offline, or the one the relay gave you in a room, is your body everywhere in the club: the same instance as the reflection, sized so its eyes sit at
  your eye height, with its head hidden from your own camera and shown only in the mirror. In a headset your controllers move its arms. With no character chosen the default
  body is unchanged. Known limits: crouching keeps a standing body, and walking is a speed-matched clip rather than the default body's planted-foot steps.
- **The FX page's knobs and crossfader are real 3D controls.** Five knobs (a fluted metal cap with a coloured top and a white pointer, turning from 7:30 to 4:30 like a
  mixer pot) and the crossfader's cap now stand on the panel. They are not in the way of a ray, so twisting and sliding work exactly as before.
  **A / X with the ray on a knob or the crossfader resets it** (a knob to off, the crossfader to full; anywhere else A / X still jumps), and a right-click does the same
  on desktop. A held fader is now locked to the controller that grabbed it: sweep past the edge of the panel and it still lands on the end stop; let go of the
  trigger to unlock. The desk now gives light haptic ticks on the controller that holds a control (taking hold, the end stops, the fader's centre, a reset); that is
  the only vibration in the club.
- **The crowd dances more like people.** The dancers' bodies now follow the hips with a small delay (the chest, then the head, then the hands), the bounce falls into
  the beat and lets go of it slowly instead of following a cosine, and the longer moves are phrases: Bounce, Side tap and Pump are eight beats (the weight and head wander,
  the bar line is pressed harder, the side tap starts on the other foot in the second bar and the pump changes fists between two beats, with a bent elbow), Twist is four.
  Each dancer also has a personal lag (up to ~30 ms at 120 BPM) and starts a move on their own beat of its phrase, so the floor is not stepping the same way at the same
  instant. Claps still meet exactly on the beat, feet stay planted and the loops stay seamless (measured on four real dancers). Authored and checked on desktop renders,
  not on a headset.
- **The FX page's MUTE MUSIC button is now a small XFADE crossfader.** A short-throw slider with a wide cap: press or drag along it and the PA level follows at once,
  snapping to cut and to full at the end stops, with an audio taper (half-way is -12 dB) and a ~25 ms smoothing so a quick slide is a clean cut or swell.
  CLEAR FX still returns everything to full.
- **Height changes are smooth, and nobody sinks when they crouch.** A measured height, entering VR or a remote guest's new height now grows or shrinks the person at
  0.3 m/s instead of jumping (your own body, the restroom mirror double and everyone else's view of you). A remote guest who crouches or sits in a headset stays
  upright on their floor instead of sinking into it: the relay now forwards a standing guest's floor (`floorY`) as well as a seated one's. **Redeploy the relay**:
  an older relay strips it and guests fall back to the previous behaviour.
- **The VR comfort page is split, and choosing a character is a real picker.** Comfort now holds only how you move and see (locomotion, safe mode, quality, auto quality,
  credits) and a new ME page holds who you are (MY CHARACTER, MEASURE HEIGHT, SEATED MODE). MY CHARACTER opens a two-page grid of all 17 people (women, then men),
  each labelled with the kind and outfit and the current one lit, instead of a button that stepped through them one at a time.
- **Notices are calm, failures are red.** Every message used to appear as a red error box announced to screen readers as an assertive alert, including "Standing up"
  and "Your character: woman". Now failures keep the red alert, and everything else is a small, dark, low-on-screen status in a polite live region
  (`VRClubUI.toastKind` decides from the wording; `showErrorMessage(message, 'info' | 'error')` can say which).
- **Quest 1, Quest 2 and Quest Pro start on Balanced.** They have roughly half the GPU of a Quest 3, so a visitor with no saved quality choice now gets the
  Balanced tier there (6 dancers, 96 mirror spots). Quest 3 and 3S, and any headset that names no model, still start on Ultra, and a saved or in-menu choice
  always wins. The model comes from the browser's user agent (`VRClubCore.isLegacyQuest`).
- **People you cannot see are not animated on your device.** Only the pose is held; where people are and what they are doing stays on the normal clocks, so
  they are in the right place and pose the moment you look. The queue and the bouncer outside are held only when clearly behind you (more than 130 degrees
  off your gaze and over 4 m away) and resume well before they could enter your view, from the frame they stopped on, so nothing is ever seen frozen. A
  guest standing on the street while you are deep inside the club (the street is not drawn) is neither drawn nor animated for you, and returns with the
  right clip. The queue's raw idle clip also lost its finger channels (108 -> 40; the hands keep a relaxed pose).
- **The DJ monitor speakers are back to their full-detail model.** The simplified copy (10.0k down to 4.3k triangles each) looked worse up close at the DJ table, so the original
  model is restored and the optimizer no longer simplifies geometry (about +11k triangles in the empty club).
- **Fewer triangles where nobody can see them.** The truss weld rings and hoist chain links are built with 6 instead of 8 sides (a 6 cm ring with a 7 mm
  tube, seen from the floor as a speck).
  The empty club draws about 388k active triangles instead of 429k (-10%) with that change alone. Screenshots from the booth and under the rig look the same.

### Added

- **Opt-in automatic quality.** VR menu comfort page **AUTO QUALITY** and Show & Lights, Club tab: when frames keep missing the headset's (or screen's)
  budget for about 15 s, the graphics tier steps down one level for that visit only. It never steps up, never saves the lower tier, pauses on entering
  or leaving VR and in a hidden tab, and waits 45 s between steps. Off by default.
- **Frame-time instrumentation.** The render loop now records the frame-interval distribution (p50/p95/p99, share of judder and missed frames against the
  headset's refresh budget) and the CPU time of the simulation and of draw submission (`club.getPerformanceReport()`, `club.resetFrameStats()`, shown
  in the `Ctrl+Shift+D` overlay), with draw calls, active triangles, bones, lights and heap. GPU time is not measurable from a page and is not reported.
  A new `perf-scenarios` spec measures an empty club, lighting, a crowd and a crowd with the show at its peak, on desktop and in the Quest emulator.
- **Seated mode and height matching.** VR menu, comfort page: **SEATED MODE** lets you sit while your avatar stays standing (your view is lifted to
  standing eye height, easing in over a few seconds and falling away when you stand), and in standing mode your avatar now takes your real height,
  estimated as you play or set with **MEASURE HEIGHT** (stand tall for three seconds). Other guests see a person your size (a new optional `eh` field
  in the relay's state frames: deploy the relay, or they keep seeing the standard 1.7 m), and the restroom mirror shows it too. A short estimate (a
  sitter without Seated mode) is ignored. The splash is unchanged.
- **Choose your character offline.** VR menu comfort page **MY CHARACTER** / **PREVIOUS CHARACTER** and Show & Lights, Club tab, **Your character** pick
  one of the 17 people (the same ones the relay hands out), saved on the device (`vrclub.myCharacter`). Offline, that person is your reflection in the
  restroom mirror, and the first-person body follows its man/woman (`vrclub.avatarStyle`); in a room the mirror still shows the character the room gave you.
- **The DJ stage can be walked onto from any side.** Two invisible blocks left over from the old floor-standing speaker stacks stood either side
  of it and forced guests round by set routes; they are gone. In a headset the stage only counted for a walker already near its top, so you walked
  into it at floor level and stayed inside it until a jump landed on top: it is now stepped onto (a quick climb) from the floor, and off again,
  on desktop and in VR.
- **A livelier restroom.** The end of the aisle carries a backlit NOCTURNE poster, the dividers an event flyer and a hygiene sign, and the stalls a
  safety poster, marker tags and a few stickers (one painted atlas, `js/restroomArt.js`; kept deliberately sparse), with a waste bin, a wet floor
  sign and a plunger from Poly Haven (CC0). Fixtures lost their brass look: chrome, plastic dispensers, paper rolls beside each toilet.
- **Stall doors close, and move by hand.** Sitting on a toilet swings its door shut (with a lamp); standing opens it. Doors stand ajar otherwise
  and can be pushed shut or ajar with a click or a controller ray (a shut door is solid, except around someone in its doorway), which also lets
  you clear a door off a mirror. Doors are shared: a seated guest shuts that door for everyone (from the seated state frames), and a hand push is
  relay-held room state (`{type:'door'}`, late joiners get `welcome.doors`) - **the relay must be deployed** for pushes to be seen by others.
- **The couch is lit again.** It has its own warm accent light and a brighter albedo (it measured a dark ~8 of 255 against the wall), but still no
  emission, so it reads as rust-brown leather rather than a glow.
- **The mirror no longer shakes.** It was drawn twice a frame on desktop and every other frame in a headset (one eye's view for both,
  trailing the head); it now renders once per eye, every frame, at a sharper antialiased size per tier, and the reflected character
  is smoothed against headset tremor with hysteresis on walk/idle.

- **The resident DJ moves more like a working DJ.** Jog-wheel movement is now a controlled nudge rather
  than a continuous circle; knob turns use turn, hold and release phases; two-hand tweaks alternate
  intent; crowd pumps occur as occasional accents; drop poses alternate arms instead of mirroring; and
  waves are slower and finite. Beat motion is a short compression just after the beat, with restrained
  gaze and breathing motion between actions.
- **Smaller avatars on Quest.** The avatar optimizer now packs skin weights, joint indices and vertex
  colours into 8-bit accessors, welds the vertex-coloured crowd, simplifies eligible meshes and resamples
  animation keys while preserving rig height. The 24 shipped `club-*` GLBs total 14.35 MiB after optimization.
- **Height-aware club acoustics.** The balcony hears the flown PA more directly, the deck and stair
  soffits muffle the top end and add room, and the bar alcove applies a smaller warm shelf. The existing
  entrance-stair and street acoustics, beat analysis and sub channel remain unchanged.
- **The LED wall is now a complete movement and teleport barrier.** A continuous collider overlaps the
  side-wall volumes, preventing desktop or XR guests from entering the space behind the wall.
- **Lower-cost Quest rendering defaults.** XR now renders at native framebuffer scale instead of 1.2x
  supersampling, does not retain an unread drawing buffer, and uses tiered pipeline MSAA defaults:
  2x on Ultra/High and FXAA-only on Balanced. The `vrclub.vrMsaa` override remains available.
- **Scripted APK packaging.** `npm run quest:keystore`, `quest:prepare`, `quest:apk`, `quest:doctor` and `quest:art`
  create the signing key, write the wrapper config (new `--target sidequest` needs no Meta App ID, `--mode immersive`
  starts the club in VR), build the APK with Meta's Bubblewrap and verify it is signed with the certificate named in
  `assetlinks.json`, check the deployed site, and draw the SideQuest banner and icon. The generated manifest now sets
  the fields Bubblewrap's Gradle template needs. Runbook: `docs/QUEST.md`; listing draft: `docs/STORE_LISTING.md`.
- **A default set, so nobody enters a silent club.** The club now plays its own original house set (3 cycles, 15.5 minutes at
  124 BPM, 160 kbps joint-stereo, looping) whenever a guest has no music of their own. It is generated by `scripts/build-default-set.mjs` from
  maths alone (no samples, no third-party material), so it has no licence to honour or credit. It never plays over a
  saved set, is never saved to your list, and stays quiet in someone else's room. The credits and README say so.
- **SoundCloud share links.** The Share button in the SoundCloud app copies a short `on.soundcloud.com/<id>` link, which the
  player refused ("use a link to one SoundCloud track"). The relay now expands it (one redirect, from that one host, and
  the result must be an ordinary track page) and plays it like any track. Needs the Worker redeployed.
- **Music from your phone in the headset app.** The immersive app has no keyboard or window to type a link into, so the
  list of music links now lives on your account and is edited on a phone at `/link/?music=1` (up to eight HTTPS links or
  SoundCloud tracks). The headset loads it when VR starts, after linking, and from Music, Sources, ADD FROM PHONE, SYNC
  NOW. The menu buttons that used to leave VR now explain themselves instead. Fixed: after the first-run welcome choice,
  Y/B reopened the welcome page instead of the menu. Needs migration `0008_account_music.sql` and the Worker redeployed.
- **Headset pairing and an immersive launch.** A Quest has no keyboard, so a headset can now be linked to an account
  from a phone: it shows an eight-digit code, the owner enters it at `/link` (verifying their email, redeeming an
  invitation or buying access there if needed) and the headset enters VR by itself. Started with `?immersive=1`, the
  club opens straight into VR: a registered headset enters at once, a new guest is asked the photosensitivity question
  in the headset, and an unlinked headset gets a two-minute free preview and then a veiled pairing screen. Everything
  falls back to the normal 2D flow. Needs the Worker redeployed and migration `0007_device_links.sql` applied.
- **The crowd dances, on the beat, in many ways.** Everyone on the floor used to do the same single dance. Now each
  dancer moves between nine moves: the original dance, a knee bounce, side taps, clapping, fist pumps, the twist,
  hands in the air and a slow sway. Every move is locked to the music's beat at any tempo, so knees bend and hands
  clap exactly on it, and some dancers take a move at half time (clapping on 2 and 4). Each person has their own
  favourites and changes move only at the start of a bar. They clap more as a build rises and throw their hands up
  when the drop lands. When the kick drops out, in a breakdown or between tracks, they stop dancing: most sway
  slowly, some just stand, until the beat comes back.
- **A bouncer and a queue at the door.** Outside the street door a bouncer in a black suit stands with his arms folded
  and turns to keep an eye on you as you come close. Behind a velvet rope along the pavement, a line of people waits to
  get in: a couple chatting at the front, someone on the phone, the rest waiting their turn (eight on Ultra, six on
  High, four on Balanced). A warm lamp over the door lights them. They are only drawn while you are near the entrance,
  so they cost nothing on the dance floor, and the rope keeps you from walking through the line.
- **The club is a basement: a stair goes down from the street.** The street door is now at street level, 2.8 m above the
  dance floor. Inside it, a landing looks down a wide, carpeted stair (16 comfortable steps with brass stair rods, lit
  nosings and handrails) to the club's front doorway, between two railed galleries with the ticket desk and the coat
  check. Walk it on the desktop or with the VR thumbstick, or teleport onto any step; **Go to → Arrival** now starts you
  at the top of the stair. The street outside was lifted to match. Pipes and a ventilation duct that ran through the
  club's walls and hung out over the street now end inside the club, and the EXIT sign sits on the street door's lintel.
- **The music fades as you walk away from the club.** Outside, the bass through the walls is loudest at the door and
  drops steadily with distance: about half as loud 8 m away, and much quieter at the end of the block.
- **The DJ performs the set.** The DJ in the booth no longer stands in an idle loop: they mix on the jog wheels, turn
  the mixer knobs, hold a headphone cup to one ear to cue the next track, look out over the crowd (pumping a fist when
  it is loud), throw both hands up when a drop lands, and wave at you when you walk up to the booth (once, then not
  again for 45 seconds). They nod and bounce on every beat, harder as the music gets louder. They stand close enough to
  the controller to actually reach it, which the old idle DJ did not.
- **The light show follows the music much more closely.** The club now listens to the kick drum on its own, so the
  beat locks to real kicks rather than the bassline or vocals (on a test track: 127 of 128 kicks caught with no false
  beats in a breakdown, against 323 beats for 128 kicks and the wrong tempo before). The rig dips between kicks and hits
  on them about twice as deep as before, the moving heads dip toward the floor on each kick, and the lights speed up
  and brighten as the music builds and calm down in a breakdown. There are still no more than 2.5 hits a second at any
  tempo, and Photosensitive Safe Mode keeps the old gentle breathing.
- **Talk, react and type, one press away.** In a room, a bar at the bottom of the screen has **Mic**, **React** and
  **Chat**: the mic turns red while it is live, React opens the emoji, wave, nod and dance, and Chat opens a message
  box. Prefer not to talk? Type: messages appear in the chat box, peek above the bar when it is closed, and show in a
  speech bubble over the sender's head (so a guest in VR can read them). Keys: **M** for the microphone, **T** to type.
  In VR the quick menu's first row in a room is **TALK**, **REACT** and **CHAT**, where one tap sends a ready-made
  message (Hi!, Great track!, Let's dance, Come over here...).
- **The music is lowered while people talk.** While your microphone is on or someone is speaking, the music fades down
  so you can hear each other, and comes back a moment after the last word. It never changes your own volume setting
  and the lights still follow the full track. Switch it off under the Multiplayer panel's *Talk* section or VR *Safety*.
- **Clearer controls for everyone.** The corner buttons say what they open (Lights, Music, People, Go to). The
  Multiplayer panel is now a short form: your name, the room (lobby or a friend's code) and one **Join room** button,
  with the relay address tucked under *Advanced*; once in a room it shows Talk, React, People and, for the host only,
  Host tools. Every lighting section has one plain sentence saying what it does, and every VR menu page says what it
  is for. Options that are not available are hidden or disabled instead of failing when pressed: a guest's lighting
  and music controls are really disabled (and drawn grey in VR, with the reason), the mic waits until you are in a
  room, and room locking is shown only to the host. A refused microphone now says how to allow it.
- **Smaller name tags, and a switch to hide them.** A guest's tag is now a small pill sized to their name (0.6 x
  0.15 m, it was a 1.1 x 0.28 m bar) and stays sharp from across the floor; the emoji bubble is smaller too. **Name
  tags** in the Multiplayer panel's safety section and on the VR SAFETY page turns them off or on; the choice is
  remembered. Emoji still show with tags off.
- **The host runs the room's music and lights; everyone else follows.** Join an existing room by name, by a
  6-digit private code (a keypad on the VR ONLINE page) or an invite link; the first guest in is the host (named in
  the status line and, in VR, on the music and lighting pages) and the next guest takes over if they leave. Guests hear the same track at the same position
  (seeks, pauses, a new episode, even the DJ follow the host) and see the same light show: the host's cue, set-piece,
  colour and, under manual control, their console. A guest's lighting and music controls are dimmed (VR buttons read
  HOST ONLY; Space, B and F stand down), while their own comfort settings stay theirs, and **Photosensitive Safe Mode
  still removes the host's strobes**. Podcast episodes start for a guest at once; any other stream still needs
  **Listen along**. A room now holds **8** guests (it was 16): voice is a full mesh and eight is how many are drawn as
  characters. **Redeploy the relay (`wrangler deploy` in `worker/`).** Old clients keep working; an old host sends no
  lights, so a guest's show runs itself after 12 s.
- **A vanished host is replaced promptly.** Clients send a heartbeat every 10 s and the relay closes one that has gone
  silent for 30 s, so when a host's tab crashes or Wi-Fi drops, the next guest becomes host within about 40 s instead of
  whenever the network gives up on the socket. The promoted guest is told ("The host left: you are now the host") and
  asked to pick music if nothing is playing. Needs the relay redeploy; older clients are never swept.
- **Choose who your random look is drawn from.** Anyone, Women or Men: a Random look choice in the Multiplayer panel and a LOOK page on the VR ONLINE menu. It is remembered, applies at every join, and a reroll stays in the pool. Picking a pool while in a room replaces your look only if it is outside the pool. Needs the relay redeploy; an older relay ignores it and draws from everyone.
- **Multiplayer from the VR menu, with random avatars, gestures and safety tools.** The quick menu has an
  ONLINE page: connect or leave, mic, a new random look, GESTURES (wave, nod, dance and seven emoji), PEOPLE
  (mute, block, kick, ban per guest), SAFETY (personal-space bubble, mute all, lock the room, unblock all) and
  private rooms. Everyone, you included, is given a random avatar from the 17 Quaternius people and others now see
  real characters walking, waving, nodding and dancing instead of capsules (up to eight; the rest stay capsules).
  A real head nod in VR sends the nod gesture. Blocking is two-way invisibility and is remembered across sessions;
  the host can kick, ban and lock. The same controls are in the DOM panel. Your own first-person body is still
  the mannequin, so you do not see yourself as your assigned avatar. **Privacy:** the browser keeps a secret id
  and the relay shows others only a hash of it; joining a room still discloses your IP to the relay and, for
  voice, to the other guests. **Redeploy the relay (`wrangler deploy` in `worker/`) for any of this to work online.**
- **A diverse crowd.** The dance floor and the side-wall guests are now 17 different people instead of
  variations on two peasant-outfit characters: the CC0 Quaternius *Modular Women* and *Modular Men* packs,
  recoloured into a cast with every skin tone, black, brown, auburn, blond and silver hair (several older
  guests), and casual, punk, formal and suit outfits. The packs have no dance clip and a different skeleton, so
  `scripts/build-crowd-glbs.mjs` retargets the club's own dance and idle clips onto them. Each person is one
  draw call (the old characters were six), about 0.8 MB, and the files load per quality tier: a Balanced
  headset downloads about half the characters an Ultra one does, and raising the tier fetches the rest.
- **Quest browsers start on the Ultra quality tier** (it was Balanced); phones and tablets stay on Balanced.
  A saved choice still wins and the VR menu steps down to High or Balanced. Quest 3S cost is unmeasured.
- **Podcast choice: Hernan Cattaneo (*Resident*) or Miss Melera (*Colourizon*).** Pick on the splash, in
  the Audio menu or on the VR menu's new Music page; the choice is remembered (`vrclub.podcast`).
  Colourizon is Miss Melera's SoundCloud podcast, served through the relay Worker
  (`/podcast/colourizon/...`, Origin allow-listed, fixed upstream host) because SoundCloud sends no CORS
  headers; **redeploy the relay (`wrangler deploy` in `worker/`) for it to work**. `missmelera.com` hosts no
  audio. Hernan needs no relay.
- **A seek bar on desktop and in VR.** The Audio menu has a position slider with elapsed/total time and
  ±30 s buttons; the VR Music page has a seek strip you click or drag with the controller ray, ±1 min and
  play/pause. Live streams are not seekable. The host's position is shared with listeners-along.
- **The DJ follows the podcast:** a clean-shaven DJ with half-long dark brown hair in a dark tee for Hernan, a DJ
  with long straight blond hair in a grey tee for Miss Melera (both from the artists' own photos), both wearing
  headphones (a CC0 model from OpenGameArt, fitted to each DJ's ears), swapped live
  when the podcast changes (`club-dj-hernan.glb`, `club-dj-melera.glb`,
  built by `scripts/build-dj-glbs.mjs`; approximations, not likenesses). Replaces `club-dj.glb`.

### Privacy

- **Music now starts on entry by default, with a RANDOM episode of the chosen podcast** (Hernan
  Cattaneo's *Resident* unless you pick Miss Melera). It replaces the SUNSHINE LIVE radio feed. The splash toggle ("Play music on
  entry") is ticked by default, still names the servers contacted (the podcast host and Podbean, or the relay and SoundCloud for
  Miss Melera, which receive the guest's IP address) and can be unticked; that choice is remembered. The episode
  list is read from the feed on every entry, so new releases are picked up, and an episode is
  never remembered as the guest's own "last stream" (a stream the guest picked themselves still is).
  The AudioContext is created inside the ENTER click so browsers allow autoplay; if playback is
  still blocked, the next click or key press starts it. **When an episode finishes the next older
  one plays**, and so on (a dead link is skipped); past the oldest one it picks a random one again.
  Picking another stream or a file takes over and ends that chain. Previously a finished episode
  looped and entry always started the newest. This reverses the earlier privacy default
  (off until ticked) because it was asked for.
- Guests must choose **Listen along** before their browser loads a host's shared stream;
  hosts' local files (`blob:` URLs) are never broadcast.

### Fixed

- **Floor dancers no longer become still when kick detection drops.** The Quaternius choreography used to assign
  `Groove_Still` to 35% of the floor whenever it temporarily lost the kick. That looked like camera-dependent animation
  culling when a guest turned around and looked back. Every enabled floor dancer now keeps moving with the free sway
  until the beat returns.
- **Static guests now fit their surroundings.** The balcony guest plants both hands on the measured mezzanine rail and
  slowly looks around the dance floor. The bouncer and the other folded-arm watcher use relaxed idle poses instead, and
  phone-call poses were removed from both the club and its outdoor queue because they looked implausible beside the PA.
- **The club now fades in gradually as you come down the entrance stair.** The muffling used to sit flat at its
  heaviest for the whole stairwell and then open up in the last few steps of the walk to the dance floor, while the
  room's reverb, its early reflection and the crowd chatter were heard at full strength and full bandwidth from the top
  of the stair. All four now follow one smooth curve from the top of the stair to the front edge of the dance floor, so
  the music opens up steadily as you descend. The bass through the wall is unchanged.
- **Dancers no longer freeze or fall into slow motion.** Enabled NPCs now keep animating regardless of camera distance
  or direction; only a graphics-tier or district visibility change pauses them. The three dancers with authored
  Mixamo clips also keep their normal playback speed when the kick drops out instead of slowing to 45%.
- **The entrance stair was hidden under the pavement for returning visitors.** Downloaded 3D models are kept in the
  browser for 30 days, and the club reused its copy as long as the file name was the same, so a visitor who had been
  before kept the old street, whose pavement covered the new stairwell: the stair could be walked but not seen. The
  club now asks the server (one tiny request per model) whether each file has changed and downloads it again when it
  has; with no connection it still uses what it has. Copies saved before this change are refreshed once.
- **People came back frozen after changing the graphics quality.** Lowering the quality and raising it again brought
  back the extra dancers and guests standing still in mid-pose. Their animation is now restarted whenever they are
  shown again, and an end-to-end test switches Ultra, Balanced, Ultra and checks that everyone is moving.
- **Loading a character later no longer breaks the lighting limit.** Swapping the DJ, raising the quality, or the queue
  arriving outside made the model loader raise every material's light count above what the device supports; it is
  now put back after each load.
- **A locked room stayed locked after everyone left.** With nobody left to unlock it, every newcomer, including the
  host who locked it and reconnected after a dropped connection, was refused as "room locked". An empty room now
  starts over: no lock, no bans. (Relay redeployed.)
- **Blocking the host no longer leaves you stuck.** Blocking hides you from each other, so you stop receiving the
  host's music and lights; you were still treated as following them, with every music and light control locked. You
  now get your own music and lights back, and are told why.
- **Panels on phones and desktops.** On a phone the Multiplayer button covered the VJ panel's close button, so the
  panel could not be closed; panels now sit above the corner buttons. The Multiplayer panel stretched across the whole
  desktop screen and its help text was cut off on a phone; panels now have a fixed width, long text wraps, the
  "Random look" choices sit on one row, and the Multiplayer panel scrolls inside the window instead of running off the
  bottom. The VJ panel no longer covers the credits link.
- **Less work per frame for a host and in VR.** The host checked the light show for changes on every rendered
  frame, building and comparing a new frame each time; it now looks at most every 100 ms. Head-nod detection no
  longer allocates a vector every frame.
- **Black name tags and emoji on desktop.** Other guests' name tags and emoji bubbles rendered as black shapes on the
  desktop quality tiers with screen-space reflections (mobile and Quest have none, so they looked right there). The
  labels were drawn into the reflection pre-pass, and its composition blacked them out. They no longer write depth,
  which keeps them out of that pass on every tier.
- **Invisible walls in VR.** The headset's collision ellipsoid hung from the eye and was 1.6 m tall, so it
  reached the floor only at a head height of exactly 1.6 m: for anyone shorter, seated or crouching it went
  through the floor and the floor mesh blocked every thumbstick step (on the open floor and at the balcony
  stair alike); tall players were fine. It is now a torso-sized collider (0.25 m radius, 0.3 m to 1.3 m above
  the feet, never above the eye) re-hung from the tracked head height each step. Separately, a dancer or guest
  hidden by a lower quality tier left its collision box behind as an invisible person; it now follows the dancer.
  Walls, rails, the bar and visible people still stop you. Teleport is unaffected.
- **VR navigation now defaults to left-stick, head-directed walking and right-stick smooth turning.**
  Existing saved Comfort preferences are preserved; teleport/snap turn remains available on the splash
  and quick menu. Looking up/down does not create flight. Valid low/zero tracked head heights are no
  longer replaced by a 1.6 m fallback, the first pose is sampled before camera processing, and session
  entry resets the height sample. Missing tracking holds the last valid sample rather than moving the floor.
- **Stair following also corrects Babylon's queued XR height**, not just the visible camera position.
  The queued collision adjustment could otherwise lift the walker or undo a descent on the next frame.
  XR horizontal collision excludes the deck/tread mesh so its risers cannot stop entry before the
  surface follower lifts the player; walls, rails and furniture remain solid.
- **Removed the invisible partition across open entrance-area floor.** The visible collidable walls now
  own the shell boundary; equipment guards remain. Teleport blockers come from the same collidable venue
  meshes (excluding walk surfaces), so the vestibule, bar and mezzanine are no longer omitted.
- **Rotating laser beams move at one quarter of their previous speed**, with the existing speed slider
  retained. Laser-sheet choreography is unchanged.
- **Doubled mirror-ball surface spots:** Balanced/Quest 96, High 180, Ultra 280. The outgoing rays
  and two thin-instance draw batches are unchanged. Quest GPU cost still needs a headset measurement.
- Declared the existing `ROOM_INTERIOR` classic-script global in ESLint, restoring the local lint gate.
- **The brick walls were stretched.** A box gives each face the whole texture once, however big the face, and on the side faces the texture ran sideways. The 45 m side walls smeared each brick about 3x and turned the courses vertical. The walls, brick fins, pillars and ceiling now get UVs from their real size (`_applyWorldUVs`): a 1.5 m tile on the walls, 3 m on the concrete, upright.
- **Strobes no longer read as the room being lit.** Switching strobes on from the menu hands the show
  over to manual mode, where they run on a free-running timer: a burst lasted 90 ms (7 frames in a
  headset) and the speed left behind by the last cue could fire them 7 to 9 times a second. A burst is
  now about 40 ms (3 frames at 72 Hz), the free timer never exceeds 3 flashes a second, turning
  strobes on by hand resets any leftover show speed to the default, and the headset flash level is
  matched to the desktop one (0.19 mean luminance, was 0.33).
- **The headset now antialiases geometry.** The VR pipeline ran with no MSAA ("the XR layer does its
  own"), but the layer's antialiasing never reaches the offscreen target the scene is drawn into, so
  only FXAA ran and the DJ, rails and truss stair-stepped. It now uses 4x MSAA (clamped to the GPU
  limit; `localStorage` `vrclub.vrMsaa` = 1, 2 or 4 overrides it). Not yet measured on a Quest 3S: if
  frame time suffers, set it to 2.
- **VR is no longer output at 10% brightness.** Fixtures, lasers and the LED wall looked like flat
  colour in the headset and did not light the room. The VR pipeline's sharpen stage was given a
  "colour amount" of 0.1, but that value is a brightness multiplier on the finished image, so the
  whole headset frame, and its peak white, were capped at a tenth. It is now 1.0, and VR exposure
  is retuned (1.35 to 0.6) so the headset frame is about 1.8x the desktop's mean luminance with
  full-scale highlights (it was 0.37x, with peaks around a tenth). Because the strobe impulse had
  been tuned under that cap it would now be a white-out, so it moved into `vrSettings.vr.strobeImpulse`
  and was retuned from measurements (flash about 0.3 mean luminance, 0.76 before). The desktop
  sharpen gain (0.5) has the same defect and is left unchanged for now; see `BACKLOG.md`.
- **Strobes no longer vanish when the frame rate dips.** A burst is only 20-90 ms long, and the
  flash timer was counted down before it was drawn, so on any frame longer than the burst (a
  loaded headset, or the emulator) it was lit and cleared in the same pass and never reached the
  screen. In the browser, with strobes forced on and Safe Mode off, no frame ever flashed on
  desktop or in VR; now they do (the VR frame is about 13x brighter while one fires). A burst is
  drawn for the frame it fires on whatever the frame time, then counts down as before. Cadence,
  intensity, the cues that use strobes and Photosensitive Safe Mode are unchanged.
- **The laser sheets no longer streak across the room, and hang lower.** Each sheet plane turned only
  ~2 deg/s, but the bright line where the two planes cross ran at a median 1.6 m/s and up to 7.5 m/s,
  and sat 3-5 m above the dance floor. The two projectors now aim further inward with a smaller
  phase offset and a lower pitch, so the crossing drifts at ~0.4 m/s (under 1 m/s at worst) and
  stays 2.0-3.6 m up, just over the crowd. The laser speed slider is capped for the sheets so it
  cannot undo that. A new test measures the crossing on the real geometry for every sheet look.

- The beat grid no longer stops in a kick-less passage: after 1.5 beats without a kick the
  tracker keeps counting at the tracked BPM, so cues no longer freeze mid-phrase during
  breakdowns. Real kicks are counted separately.
- The Show Director's colours were being overwritten: the spotlight palette cycler kept
  swapping the heads to the next palette entry every few seconds while the show was driving.
  It now stands down like the other legacy cyclers.
- The laser sheet no longer has a source behind the LED wall. It only hangs from the truss:
  the `liquidPlane` look now uses the left truss mount (vertical sweep), and the default and
  fallback origin is the left truss.
- Show cue changes no longer freeze the frame while shaders recompile. The six moving-head
  lights were enabled and disabled per cue, re-slotting every lit material (17–20 new shader
  variants and 0.4–1.1 s freezes per switch, measured). They now stay enabled and dim to zero.
- Two 1024² shadow maps (~134 casters each) are no longer rendered every frame on the ultra
  and high tiers; no material ever sampled them.
- Enter VR waits ("Preparing VR…") until the background DJ console and speaker models have
  loaded and compiled, instead of opening the headset into ~12 s of 250–600 ms stalls.
- A live stream that drops or stalls mid-session is reported and reconnected (up to three
  attempts); local files that cannot be decoded say so.
- Removed 19 LED wall patterns the playlist could never reach, including a 15 Hz full-wall
  strobe that ignored Safe Mode.
- Disposing the club releases the whole WebXR default experience and its controller observer.
- The desktop and VR frame rate is no longer capped below ~10 fps by eye adaptation. Writing
  `imageProcessing.exposure` every frame notified ~550 materials, each of which walked all
  ~1,100 meshes (104–130 ms per write, measured). Exposure now updates the post-process
  uniform without the material cascade; a strobe's exposure spike is no longer cancelled in
  the same frame.
- Mirror-ball ray casts are ~2.5x cheaper: the surface predicate, run for every scene mesh
  on every pick, now memoises its name match instead of rebuilding a keyword array.
- The desktop camera can no longer walk out through the front wall or fly over the 4 m
  collision band and through the side walls or roof; the visible shell and ceiling collide.
- VR jump (comfort off) follows real gravity (~0.45 m apex) at every refresh rate and lands
  at the player's own eye height; it was a ~1.2 m lift whose speed scaled with Hz and that
  re-seated players at 1.7 m.
- Photosensitive Safe Mode now also stops the dance-floor edge strip from strobing (~3 Hz)
  in the legacy show's strobe phase, reachable whenever the Show Director is switched off.
- The VJ beat envelope, master-intensity smoothing and Show Director energy follow wall-clock
  time instead of a per-frame step; onset detection no longer allocates a sorted copy per frame.
- Pressing Play resumes an AudioContext the browser suspended after the first track.
- Multiplayer: the microphone is released on a terminal relay close; a second Enable Mic
  click during the permission prompt can no longer leak a capture; late frames from a
  dropped session no longer create an avatar that never leaves.
- VR smooth locomotion, sprint, jump and the Y/B quick-menu binding work again. Babylon
  forbids MOVEMENT and TELEPORTATION together, so comfort mode now swaps the features
  instead of enabling both, and controller bindings no longer depend on locomotion.
- Remote guests stand on the floor (the wire's `y` is eye height), snap into place on join,
  turn the short way round, and disappear when the relay connection drops.
- WebRTC voice connects whichever guest enables the mic first, renegotiates a mic enabled
  later, and keeps listening while muted; remote voice is also bound to a muted media
  element for Chromium.
- PA speakers are no longer mirrored: the glTF handedness conversion is preserved instead of
  being reset and patched with a `scale.x = -1` on the DJ console.
- PA speaker textures load through the cached TextureLoader and never fall back to magenta.

### Added

- **The street outside the club.** The vestibule's street door now opens onto a night avenue built from the CC0
  Quaternius *Downtown City MegaKit (Standard)*: two rows of buildings with lit rooms, crosswalks, planters, a sky and a
  distant skyline, fenced at both ends. It is one baked 6.7 MB GLB (`scripts/build-city-assets.mjs`; 148k triangles,
  about 5 draws per building), lit by two lights that reach only the city, drawn only near the entrance, and the
  door stays shut if it cannot load. The club's walls, ceiling and floor now end at its facade instead of running 12 m
  out over where the street goes. New `street` camera preset (`6`, a Street button, and the VR menu's Travel page).
- **Outside you hear only the low bass.** On the street the music is a bass-only 24 dB/oct low-pass (90 Hz down the
  avenue, 180 Hz at the door), the room's reverb and the crowd bed fall silent, and the sub channel carries the thump,
  fading with distance from the door. Fog thins and turns night blue outdoors.
- **Paged VR quick menu** (lighting, effects, show, quality, comfort and safety, travel, reset) with live
  Balanced / High / Ultra switching on Quest.
- **Graffiti** on the walls: five CC BY 4.0 decal packs by karlwirbelwind (Sketchfab), packed into one 2048 px
  WebP atlas by `scripts/build-graffiti-atlas.mjs` and painted as one alpha-tested mesh (one draw call). The paint
  uses the wall's own brick normal map and mortar occlusion, so it follows every brick and joint. Credited in
  `#modelCredits`; provenance in `ASSETS.md`.

### Changed

- **NOCTURNE neon logo:** the club sign now follows the supplied reference with thin white geometric
  tubing and a neutral smoky halo instead of the previous pink neon treatment. The same atlas-backed
  logo is displayed outward above the street entrance, without adding a second texture or draw-call path.
  The letters are now the artwork's own: the wordmark is drawn from measured path geometry
  (`js/nocturneLogo.js`) rather than from a font, so the cut-open O, the stemless R, the three-bar E and the
  N's pointed corners survive everywhere — on the splash screen, over the dance floor and over the street
  door. One definition feeds all three, and a test fails if they drift apart.
- **A cleaner splash screen.** The entry screen no longer carries the podcast picker, the name of the show it
  will play, or the servers behind it (including the club's own relay host). The shows, where their audio comes
  from and the privacy note about streaming all moved into **ⓘ Credits & licences**, and the choice of DJ set
  lives in the Audio menu and on the VR Music page. The music question is gone too: a club has music playing
  when you walk in, so ENTER always starts a DJ set and you change or stop it from the 🎵 menu inside. The
  headphones emoji was replaced by the club's own NOCTURNE neon wordmark — the same logo that hangs over the
  dance floor and over the street entrance — and **VR Comfort** is now a single button you press to turn on,
  like Photosensitive Safe Mode, instead of a checkbox with a paragraph of explanation. Every emoji and
  decorative symbol is gone from the entry screen as well — the shield, the compass, the play arrow, the
  warning triangle and the diamonds around the subtitle — leaving the wordmark and plain words.
  Its animated gradient now moves inside a viewport-sized layer instead of rotating an oversized layer.
  Decorative compositor overflow is clipped at the viewport while the card itself remains scrollable in a
  genuinely short window, so the side scrollbar no longer appears and disappears or shifts the card.
- **Lighting rig pulled in over the dance floor**: the side cross beams, their six moving heads and the two
  side lasers moved from x ±8 to x ±7.6 (`CLUB_POSITIONS.sideTrussX`), further from the balcony and the bar,
  and 0.8 m clear of the flown PA cabinets. The side lasers were also fixed: they were
  offset along the rotated beam's wrong axis and hung 2 m off it (x -10 and +6); they now hang on their beams.
- **VR is lit by the show**: the headset's base room fill dropped from 0.10 to 0.015, environment reflections
  from 0.65 to 0.25, fixture bounce is 0.6x the desktop's (it was 1.3x) with a lower cap, and the headset's eye
  adaptation no longer brightens a dark room. Mirror-ball reflected shafts are about twice as visible.
- **The balcony and its stair work in VR**: the deck and every tread are teleport floors, and the headset is
  held on whatever surface is under its feet. The previous follow read `realWorldHeight` outside the XR
  frame, which throws, so it never ran. With comfort off you can also walk up and down the stair and on and
  off the balcony with the thumbstick: camera gravity (which sank the eye against a collision ellipsoid hung
  from it, so no stair could be climbed) is gone in the headset, walking steps are level and capped at
  25 cm so a frame hitch cannot launch you up the stair slope, and stepping off an edge falls under gravity.
  Covered by Quest-emulator tests for teleporting and for walking.
- **Laser sheet**: the bright line where the fan met the floor is removed.
- **The VR quick menu stays put**: it opens 1.8 m ahead where you are looking, upright and facing you, and is
  then fixed in the room instead of following every head movement.
- **Credits are a collapsed "ⓘ Credits & licences" disclosure** in the bottom-left corner instead of an
  always-open panel over the scene; the intro screen names every CC BY creator.
- **Renamed to NOCTURNE** everywhere a visitor sees the name: the intro screen, the browser tab, the
  page heading and the installed-app name (`manifest.json`; its `id` is unchanged, so installs update).
- **Wall art removed**: the two welded ring-and-bar sculptures (amber on the left wall, cyan on the
  right) are gone.
- **Lasers, ultra-realism pass** (ceiling beams and light sheet):
  - Beams were 4-8 mm cylinders, sub-pixel at club distances, so they aliased into dashed, crawling
    lines. They are now one camera-facing ribbon batch, never under a few pixels wide, with brightness
    divided by that widening, a Gaussian core and a faint scatter halo (15 draw calls -> 2).
  - Beams leave each projector's underside aperture and end on the wall, floor or ceiling they reach
    (the side units shone through the side walls), throwing a dot there.
  - Forward scatter (Henyey-Greenstein): a beam running toward you glows brighter than one seen side-on.
    Brightness follows the haze, never the fog colour, and decays slightly along the beam.
  - Diode colours (638 / 532 / 445 nm) instead of sRGB primaries; housings no longer glow.
  - The light sheet's smoke noise never showed (Babylon's noise writes alpha 1); it now does. The fan
    dims with distance from the projector, is brighter at its scan edges, reads as a bright line edge-on
    and a veil face-on, and runs on until it meets a surface.
  - Mirror-ball reflections are clipped to the real shell (ceiling 9.85 m, front wall), not the
    narrower walkable band, which had parked spots on invisible planes at y 8 and z -5.
- **Signage**: the generic CLUB, VR and DANCE neons are gone. The club's name, NOCTURNE, now hangs over
  the doorway inside the club as one 6 m neon piece facing the DJ and the dance floor, in widely tracked
  pink outline lettering. It is
  drawn into the existing signage atlas, so the signs remain two draw calls with no added light.
- **Babylon.js 8.30.5 -> 9.28.0** (vendored; the manifest hashes match the npm tarballs as well as the
  CDN). The 9.0 breaking change (TC39 decorators) only affects code that applies Babylon decorators to
  its own classes, which this app does not. With animation frozen, a desktop and an emulated-headset
  frame are pixel-equivalent to 8.30.5 (mean luma 6.12 vs 6.25 and 3.95 vs 3.97; the render-state
  snapshot is identical), the contract and unit tests pass, and the browser suite passes (the desktop-vs-VR image-structure check read r=0.67 once under load, then 0.87-0.89 on four reruns, as before). The cost
  is size: `babylon.js` 7.2 -> 8.4 MB and the glTF loader bundle 338 -> 829 KB. Dev tooling moved up too:
  Playwright 1.63, IWER 2.5 (its offset-reference-space bug is still there, so the harness shim stays),
  glTF Transform 4.5, ESLint 10 (needs Node 20.19+, so `engines` now says so) and Wrangler 4.141 in the
  worker lockfile. The cache token is bumped so returning visitors fetch the new runtime.
- Far lighter to load and to draw, with no visible change. The LED wall is one mesh coloured from
  a 21x10 texture instead of 210 planes (draw calls from the entrance view 564 -> 355; the wall
  210 -> 1). The two big models are optimised by `npm run optimize:models`: the DJ console's textures
  are 2048 px WebP instead of 4096, the speaker GLB carries no textures (the app already used
  external ones, which are resized), and 12.7 MB of unreferenced console textures are gone. Asset
  payload 65.3 -> 21.1 MiB; estimated GPU texture memory 1,450 -> 224 MB. `test/e2e/budget.spec.mjs`
  and a contract test guard both.
- The hall reads as an old factory: the dance floor is worn, patched, oil-stained concrete
  (Poly Haven `concrete_floor_damaged_01`, CC0) instead of clear-coated "wet" tiles, with
  no clear coat and a full-strength roughness map. Screen-space reflections now skip
  dielectrics, so only metal (truss, rails, DJ gear, mirror ball) mirrors the room.
  Rust-brown steel I-beam girders span the roof.
- The laser sheet has a projector on each side of the rear truss. Both stay hung; the
  active look decides which one emits, and the idle one parks with a dark aperture.
- Production deploys the built `dist/` from CI only after verify, e2e and audit pass.
- Material freezing is controlled by an explicit `mutable: true` option, not name matching.
- Every first-party script runs in strict mode in development, as it already did in the bundle.
- `init()` and `updateSpotlights()` are split into named per-phase methods.
- The audio panel reports offline/online transitions; the README documents offline use.
- **Photosensitive Safe Mode is never switched on automatically.** It used to turn itself on under
  `prefers-reduced-motion: reduce`; it is now off unless the guest turns it on. The photosensitivity
  warning and the opt-in stay on the splash before anything renders, a choice the guest makes is
  remembered, and the in-headset menu still has a SAFE MODE button. (Product decision; this
  deliberately reverses the earlier accessibility default.)
- **Strobes support the rest of the lighting.** They were solos in about 6% of the show's bars; they
  are now a once-per-bar accent under the heads, lasers and laser sheets through the groove and the
  build (37% of bars), for tension. The opening, the breakdown arc and the comedown stay strobe-free.
  Layered strobes stay at about 0.5 flashes a second at any tempo, and a unit test enforces it.

### Added

- **Bass bins under the PA.** Sketchfab's *Bass Bin 3 - Subwoofer* (CC BY 4.0, darksoundlab) now hangs on chains under each flown speaker,
  facing the room, shaded by the speaker's own accent light and credited in the product. The optimiser shrinks it from 4.7 MB to 1.6 MB and
  joins its 12 meshes to 6, so the two bins cost 12 draws. The loader derives their placement from each speaker's measured underside.
- **A steel mezzanine and stair.** A balcony along the left wall (deck at 3 m, rails, columns, X-bracing) overlooks the dance
  floor and is reached by a 16-step steel stair from the floor near the entrance; a high table and two stools stand on the
  deck, and a BALCONY camera preset (key 5, desktop panel, VR quick menu) puts you on it. Textures are Poly Haven *Metal Plate*
  and *Metal Plate 02* (CC0); the stools reuse the bar's model. Five merged meshes, one scoped accent light.
  `js/mezzanine.js` is new; `node scripts/build-mezzanine-assets.mjs` rebuilds the textures.
- **A bar and an entrance.** The front wall now has a 4 m doorway into a lit vestibule (red carpet, brass queue
  ropes, ticket desk, coat check, street door, ENTER/EXIT neon); the ENTRANCE destination puts you there. On the right wall
  stands a bar: a dark-wood counter (Poly Haven *Dark Wood*, CC0) with five Poly Haven *Metal Stool 03* stools, a
  back bar with three backlit shelves holding twelve recognisable bottle shapes (vodka, gin, rum, whisky, bourbon,
  tequila, champagne, three liqueurs, lager, wine) as one draw call, pendant lamps, a BAR neon sign and a female bartender
  (the Quaternius female guest in a black outfit). The talking pair of guests moved off the counter.
  `js/barProps.js` and `js/venueDressing.js` are new; `node scripts/build-bar-assets.mjs` rebuilds the Poly Haven assets.
- **Realism pass, phase 1.** The three wall signs now read CLUB, VR and DANCE (they were blank slabs, and none of them faced the room) and the two exit signs read EXIT; all five are one atlas and two meshes. Every character has a soft contact shadow, so people no longer hover. The reflection environment is a dim industrial interior (Poly Haven, CC0) instead of Babylon's sample sky, so metal picks up a believable cool reflection. The wall, floor and ceiling use one packed occlusion/roughness/metallic map each. Draw calls 347 -> 329, texture memory 224 -> 210 MB. `scripts/pack-orm.mjs` is new.
- **Guests off the dance floor.** Two new Quaternius characters (CC0, leather jackets, ~2.8 MB each,
  from Universal Animation Library 1 and 2) fill dance-floor slots and also stand by the side walls:
  a pair talking, someone on a call, someone watching with folded arms, one nodding along. They use
  the clips `Idle_Talking_Loop`, `Idle_TalkingPhone_Loop`, `Idle_FoldArms_Loop`, `Yes` and `Idle_Loop`;
  each character evaluates only the clip its slot asks for. 2 guests on the balanced tier (Quest), 4
  on high, 7 on ultra. The headset cost of the extra skeletons is unmeasured.
- Quaternius characters are cheaper to draw: the optimiser merges skinned parts that share a skin and
  a material, so a character is 6 meshes instead of about 12, and the existing dancers and DJ are
  smaller files (1.3-1.6 MB instead of 1.8-2.2 MB). Draw calls from the entrance view: 355 -> 347 even with the two guests added. A contract test keeps them that way.
- Spatial audio now sounds from the right side. Babylon is left-handed and Web Audio is
  right-handed, and every coordinate was passed through unconverted, so the PA, the crowd bed
  and guest voices were heard in the opposite ear to where they appeared (in the headset,
  turning right moved the stage to the right ear). `AudioUtils` now converts them, and the
  listener's up vector follows head tilt. Covered by unit tests and by
  `test/e2e/audio-spatial.spec.mjs`, which plays noise through the real graph.
- Headset-free VR coverage in the Playwright suite. `test/e2e/vr-session.spec.mjs` checks the
  spawn pose, headset and controller tracking, a ray-selected menu button, the 30 degree snap
  turn and teleport landing (including the DJ-platform blockers). `test/e2e/vr-parity.spec.mjs`
  compares the desktop and VR render state and image at one pose and fails on any
  undocumented difference. The IWER emulator is patched for its offset-reference-space bug.
- **The LED wall is now lit through most of the show, as an accompaniment.** It was dark for 76% of the
  show's bars (on for only 24%), so the beams, lasers and sheets played against a black back wall. It is
  now on for about 69%: `firstLight`, `sideways`, `crossfire`, `laserStorm`, `driftAway` and the three
  laser-sheet looks keep a lit wall at a reduced `ledLevel` (0.75 to 0.85), in a colour that complements
  the rig where there is one (teal against red heads). A dimmed wall eases in from dark rather than
  popping on under a beam cue. It stays dark only for the deliberate solos: the mirror ball, the strobe
  looks, the laser-sheet solo `liquidPlane`, `beamsOnly`, the comedown and blackout. A test fails if the
  wall's share of the show falls below 60% or a new look goes dark without being listed as a solo.

- **Warehouse shapes: the LED wall as a flashing, moving club screen.** Eight beat-cut programs - bars,
  blocks, rings, slats, diamonds, a scan, a checker and a radar - chosen on bar lines from the music's
  energy: a quiet groove gets big slow moves, a peak gets flashing shapes on every beat. It runs in one
  colour, in multi-colour (the wall colour, its complement and white) or in black and white, per look
  (`ledMulti` / `ledMonochrome`); six peak and breakdown looks now use it. Flashing is governed: at most
  one flash per 0.4 s whatever the tempo, shapes step at most 2.5 times a second, no program fills the
  wall, and Photosensitive Safe Mode keeps the motion but removes the flash. A test simulates tempos from
  96 to 200 BPM and fails if any of those limits is removed.
- **The LED wall can now complement the beams instead of always copying them.** Every look
  used to paint the wall in exactly the beams' colour. A look can now set `ledHarmony`
  (`analogous`, `complement`, `triad`, or `follow` to share the lasers' partner colour) and
  the wall takes that hue off the beams'. `theClimb` now builds red heads against a cyan
  wall, and `releaseHit` puts the wall and lasers in one colour against the heads. Looks that
  say nothing still match, and a colour-locked look always matches. Also fixed: the *breathing*
  wall ignored the show colour entirely (a fixed blue-to-red), so no harmony or colour lock
  could reach it; it now paints the colour it is given.
- **A real body for the player, and for other guests.** The local guest was a dancer clone
  replaying a slowed dance, and remote guests were a capsule and a ball. Both are now people
  on the same dancer skeleton, posed every frame by a new `AvatarRig` so you can move freely:
  feet plant and step at your actual speed, the hips follow your eyes (and turn in place),
  your head, neck and spine share the twist and pitch, arms swing against the legs, and
  crouching and flying follow your eye height. In VR the arms are IK'd to your controllers
  and the hands take their orientation. Looking down on desktop shows your chest, arms and
  boots rather than the inside of the shoulders. `vrclub.avatarStyle` (`female`/`male`)
  picks the body; `setLocalAvatarStyle()` switches it. Remote guests get the same body
  (first four; later ones stay capsules). A new headless test runs the real skeleton and
  fails on sliding feet, stretched limbs, a missing stride, or a rig slower than 2 ms/frame.
- **Underground Sequence, a basement film for the LED wall.** A 38-bar, six-scene pattern
  (index 18) replaces the rainbow spiral in the `theWave` look: DESCENT (a service tunnel
  with lamps rushing past), SIGNAL (an oscilloscope on a CRT graticule), CONCRETE (brutalist
  tiles igniting on the beat), HAZARD (warning chevrons behind a shutter), DATAFALL (terminal
  columns) and SUB (a liquid-light surface carried by the bass). Scenes change on the director's
  bar lines, dip through black, leave a phosphor trail, and restart at DESCENT whenever a cue
  hands the wall over. Amber appears only in colour looks; monochrome looks stay monochrome. A
  unit test simulates the whole loop and fails on any panel crossing half brightness more than
  3 times a second or any abrupt whole-wall step.
- **Smoke is lit by the beams it sits in (desktop).** Haze puffs and dust motes inside a
  moving-head cone brighten and take its colour with a forward-scatter phase term; dust is
  visible only in beams; beams read the density of the medium they cross.
- **The laser sheet now fires from both truss projectors at once.** It previously emitted from
  only one side at a time (the look picked which), so the other projector hung dark. Every
  sheet look now sends a fan from each side: the right one mirrors the left's sweep and
  trails it in phase, so the two planes scissor and cross over the dance floor. The fans share
  materials, so it adds two draw calls and no extra textures. A look can still pick a single
  side with `laserSheetOrigin: 'ceilingLeft' | 'ceilingRight'`.
- **Strobes are now a locked part of the show.** They used to fire on a random timer, so a
  flash never landed on the kick. Looks can set `strobeSync`: the peak's white chase and
  detonation hit on every kick (the chase steps the corners in order), a new
  *strobe floor* fires all four corners on every kick over a black room, a *strobe offbeat*
  chases between the kicks, and a *heartbeat* look puts one hit on each downbeat inside the
  build. The countdown's strobe ladder now climbs the grid: downbeat, every kick, then a
  kick-and-offbeat roll. Measured in the club on a 124 BPM kick: hits land at 0.07 of a beat
  after the kick (on-beat) and 0.58 (offbeat). Photosensitive Safe Mode still suppresses all
  of them, and the opening and groove stay strobe-free.
- **A breakdown arc for progressive sets.** The show now notices when the kick has been gone
  for ~two bars after a groove and plays *The Breakdown* for as long as it lasts: the floor
  drops out (blue mirror ball), a laser-sheet plane drifts over the crowd, the wall opens in
  teal aurora, then the rig winds up and the colour turns hot magenta. It is strobe-free.
  When the kick returns the show re-locks the bar grid to it and fires *The Release* (every
  system for one bar) straight into IGNITION. A sustained silence ends it in AFTERGLOW.
- AFTERGLOW now ends on *Sunrise*: a 16-bar amber aurora that warms and brightens.
- Looks can pin the master colour (`hue`), so a cue's colour is a design decision.
- **The kick now reaches the fixtures.** The look's punch scales a per-frame kick pulse that
  lifts the moving heads, their beams, the lasers, the laser sheet and the LED wall, and
  nudges the mirror ball's spin. Previously it only touched exposure, strobes and the
  ambient fill. The wall also shimmers slightly with the hi-hats. Halved in Safe Mode.
- **Latest Resident — Hernan Cattaneo** in the Audio menu plays the newest episode of the
  *Resident* podcast. On click it reads only the first 64 KB of the public RSS feed (one
  range request instead of ~2.6 MB) and streams the Podbean MP3, which sends CORS headers
  so the show reacts to it. `connect-src` allows `podcast.hernancattaneo.com` for this.
- A dropped on-demand episode reconnects at its playback position instead of restarting.
- Production browser coverage now verifies laser-sheet exclusivity, the exact moving
  strobe sequence, Photosensitive Safe Mode suppression, synchronized room colors,
  and the mounting point and motion axis of both ceiling-sheet variations.

### Fixed

- Moving heads now cast materially brighter, saturated direct light with stronger HDR
  lens cores, volumetric beams, and receiving-surface pools. Exposure adaptation and
  the existing indirect-bounce ceiling still preserve blackouts and room contrast.
  Beat punch now rides above a 65% output pedestal (75% without audio) instead of
  holding peak looks near half output between pulses.
- Mirror-ball cues no longer enable a late real SpotLight that invalidated frozen PBR
  light buffers and caused the DJ, dancers, and truss to disappear on desktop and VR.
  The existing emissive beams, reflected spots/rays, and room bounce retain the effect.
- Removed the ineffective audience blinder meshes, animation state, NOCTURNE cues and
  controls. Strobes remain the sole high-impact white fixture and stay governed by
  Photosensitive Safe Mode.
- Strobe impulses now illuminate frozen room materials through the always-compiled
  ambient fill and add a brief XR-rendered retinal glare veil. The local flash light,
  bloom and exposure spike remain, while Safe Mode restores every value immediately.
- The DJ now faces the dance floor instead of the LED wall. Laser-sheet cues now
  appear in every NOCTURNE movement, scan lower and more slowly, and illuminate
  short-lived, palette-synchronized smoke pockets inside the moving sheet.
- Animated NPC meshes and the merged/instanced ceiling truss are now exempt from
  unreliable stereo frustum rejection. Crowd animation LOD uses distance only instead
  of testing skinned hierarchy roots, preventing both systems from disappearing after
  sustained XR head movement.
- VR lighting now uses a brighter headset-specific exposure with stronger glow and
  a lower, still-controlled bloom threshold, restoring fixture and beam presence
  without applying the desktop pipeline's broad LED-wall wash.
- Moving heads now enable their real SpotLights when their beams are active instead
  of only changing intensity on permanently disabled lights. VR uses stronger real
  illumination, HDR lens cores, and soft beam-aligned glare driven by the active XR
  camera, so looking into an aimed fixture produces a white-hot source response.
- Pencil lasers now retain their physically narrow cores while using HDR emission and
  selective glow in VR. Mirror-ball incident beams, outgoing rays, reflected shafts,
  lenses, and source flares receive headset-specific brightness without adding lights.
- Strobes now fire as short 45-90 ms white bursts with a soft flare face, one brighter
  shared light, full transient bloom, and a brief exposure impulse instead of lingering
  grey rectangles. Photosensitive Safe Mode still suppresses the cue and immediately
  restores both bloom and exposure.
- Persistent VR smoke now retains enough ambient haze and floor-fog particles to stay
  visible between machine bursts, with a small headset-only opacity lift that is fully
  restored to desktop values on XR exit.
- NOCTURNE now repeatedly gives the LED wall, lasers, mirror ball, and moving heads
  exclusive passages. Nine recurring looks are single-subject cues; layered systems
  remain reserved for builds, transitions, and peak detonation/afterburn moments.
- NOCTURNE now includes recurring strobe-only clockwise chases, diffuse laser-sheet
  passages through the existing haze, and selected full-room color locks that align
  the LED wall, pencil lasers, moving heads, and mirror ball to one master hue.
- The existing laser-sheet effect is now constructed during startup, originates inside
  the rear wall, uses restrained additive haze scatter without writing depth, and no
  longer floods the dance floor like an opaque surface.
- Laser sheets now vary between the rear wall and left/right ceiling-truss mounting
  points. Authored cues move them slowly either vertically or laterally while reusing
  one transparent mesh and no additional GPU lights.
- VR now renders at a conservative 1.2x per-eye framebuffer scale with FXAA retained
  as a compositor-independent fallback, reducing jagged truss, rail, and fixture edges
  without enabling a heavyweight headset-only pipeline.
- Moving-head volumes no longer use a negative depth bias that distorted stereo
  occlusion, mirror-ball beam gradients now expose their alpha channel, and the frozen
  floor probe no longer captures a stale frame of the animated LED wall.
- The DJ avatar now faces the dance floor instead of the LED wall. Existing wall-neon
  planes are opaque and visible from inside the room rather than entering the VR
  transparency path or disappearing through back-face culling.
- Mirror-ball reflections now rotate with the ball's actual Babylon transform instead
  of sweeping in the opposite direction. Reflected shafts are correctly aligned to
  their Y-axis geometry, sparsely haze-gated, distance-faded, and terminate in soft
  projected spots. All four incident fixtures now render equally legible restrained
  shafts while only one consumes a real GPU light slot.
- Restored the four audience blinders that were still exposed in controls and NOCTURNE
  cues but had no meshes or update path. Strobes now use larger emitter faces and a
  synchronized burst clock so both fixture types produce readable hits.
- Moving-head beams now use lower-density atmospheric scatter, view-angle edge falloff,
  and a full fade before the receiving surface instead of reading as hard translucent
  cones.
- NOCTURNE now owns LED hue timing as well as pattern timing. The LED wall and mirror
  ball receive the VJ Director's phrase palette together, eliminating independent
  three/four-second color clocks that broke authored looks mid-cue.
- Model and avatar teardown now releases owned containers and procedural hierarchies;
  disposing during a GLB download also aborts the body read.
- IndexedDB quota recovery now selects timestamp-indexed keys instead of deserializing
  every cached binary payload into memory.
- Service-worker updates wait for an explicit **Reload now** action instead of ejecting
  users from an active desktop or XR session.
- Exiting XR preserves static material freezing, and the audio overlay rejects duplicate
  activation.
- Development dependency advisories were cleared, including a tested `sharp` override for
  the glTF optimization toolchain.
- Balanced and high graphics tiers instantiate only their visible crowd during startup;
  raising quality creates the missing dancers on demand.
- **Photosensitive Safe Mode is now reachable before the strobes fire.** A warning and
  an opt-in toggle sit on the splash screen, the preference defaults to on under
  `prefers-reduced-motion`, and the in-app control is the first section of a panel that
  can now actually be scrolled. Previously the only control was clipped off-screen on any
  viewport under ~1070 px tall.
- **The audio button is on screen.** `margin-bottom: -60px` (a workaround for a collision
  with the camera bar) had pushed ~90% of it below the viewport.
- **`updateAnimations()` now runs before `scene.render()`**, removing a permanent
  one-frame lag from every fixture, the head-bob and the eye adaptation.
- **Beams no longer disappear permanently**: two unclamped `Math.acos()` calls could write
  NaN into a pooled quaternion, poisoning the world matrix for the rest of the session.
- **The device light budget now reaches the GPU.** The clamp was suppressed by
  `blockMaterialDirtyMechanism` and by material freezing; unblocking it naively then
  produced a continuous `GL_INVALID_OPERATION: uniform buffer too small`. Both are fixed
  and verified at runtime (0 of 477 lit materials over budget).
- **The PWA works.** The service worker precached unversioned URLs the page never requests
  (so every core asset downloaded twice and nothing was ever served from cache), was copied
  unmodified into `dist/` where all its paths 404 (and `addAll` is atomic, so production
  precached nothing), cached ~100 MB of binaries IndexedDB already owned, and had an
  offline fallback that could never hit. It now caches an app shell whose URLs are generated
  by the build, and ships an update prompt instead of hot-swapping the controller.
- **Production can no longer silently lose a source file**: the bundler derives the script
  list from `index.html` instead of keeping a second, untested copy.
- Nine frame-rate-independence violations; `dt` was also 4% short of real time.
- A shared `lastColorChange` property meant neither the spotlight nor the LED palette
  cycler honoured its own interval.
- The dance-floor LED strip divided an already-normalised audio value by 255, making it
  non-reactive and brighter with no audio than with it.
- Strobing spotlights never dimmed their actual `SpotLight` (a dead assignment 350 lines
  from its overwrite), so the floor never went dark between flashes.
- The strobe bloom spike was never restored when safe mode was enabled mid-flash.
- Sub-woofer grilles latched at their last excursion whenever bass stopped.
- `dispose()` leaked seven categories of GPU and host resource, including a whole second
  HDR pipeline when disposing during a VR session.
- VR jump and sprint were dead in every session after the first.
- The RETRY button hung the app forever instead of retrying.
- `ModelLoader` left orphaned geometry *and* a duplicate model in the scene on any
  post-load failure.
- `TextureLoader`'s reference count did not count references (a use-after-free trap).
- The fetch deadline did not cover the response body, so a stalled download hung startup.
- IndexedDB writes resolved before commit, silently losing quota errors.
- `LightFactory.disposeGroup()` skipped every other light.
- The `forced-colors` media block targeted class names that do not exist in the document.

### Added

- A camera-relative VR quick menu opened with the Quest `Y`/menu button. Controller
  rays can toggle spots, lasers, mirror ball, strobes, blinders, LED wall and smoke,
  advance the LED pattern, or close the panel from anywhere in the club.
- Photosensitivity warning and splash-level Safe Mode opt-in.
- Keyboard shortcuts: `Space` play/pause, `B` blackout, `F` drop, `1`–`4` camera presets.
  The debug overlay moved from a bare `D` (which collides with the movement keys) to
  `Ctrl+Shift+D`.
- A RESET button restoring documented VJ defaults, volume control, a now-playing readout,
  and persistence of the last stream URL.
- Real PWA icons (192/512/maskable) generated by `npm run icons`, plus `id` and `scope` —
  the app was not previously installable.
- `LICENSE` and `ASSETS.md` recording the licence and provenance of every shipped binary.
- `_headers` for static hosts, which send no `frame-ancestors` of their own.
- CI: a Windows matrix leg, a 75 MB payload budget, `npm audit`, and build artifacts.

### Changed

- The PBR environment texture is vendored; the critical path is now entirely same-origin
  and a contract test enforces it.
- Deploy payload reduced from 109.5 MB to 60.9 MB by shipping only referenced model assets
  and deleting ~30 MB of unreferenced and duplicated files.
- "Enter VR" is a top-level control with a real capability check; the settings panel that
  contained nothing else was removed.
- The DOM and in-world VJ surfaces now delegate to shared `VRClub` methods instead of
  reimplementing the same actions differently.
- Cycling controls keep their value in the label instead of reverting after 1.5 s.
- Accessibility: `aria-pressed` on every toggle, named sliders with `aria-valuetext`,
  `role="group"` instead of a contradictory `role="dialog"`, `inert` main content behind the
  splash, 44 px targets, and a non-colour active-state marker.
- Responsive breakpoints and safe-area insets (the stylesheet previously had none).
- 16 source-scanning tests replaced with behavioural ones, including a smoke test over all
  37 LED wall patterns and a guard against reintroducing a fixed 60 fps frame step.
- `npm start` no longer serves source files with a one-year `immutable` cache header.

### Added (earlier in this cycle)

- The official SUNSHINE LIVE Techno radio feed now starts when the guest enters the
  club, providing audio-reactive music by default while remaining replaceable from
  the audio panel.

### Changed

- Aligned desktop and DJ-table VJ controls with the implemented four spotlight
  patterns and core fixture capabilities; Safe Mode now suppresses moving-head flashes.
- Camera viewpoints now collapse behind a compact camera button and close after selection.
- Synchronized PA collision volumes and documentation with the existing rear-truss rigging.
- Restored desktop/VR scene parity: the XR camera now receives bloom and tone
  mapping, runtime fixture materials remain animated, VR haze uses its configured
  density, and entering XR no longer removes mirror-ball reflections.
- Removed the obsolete right-wall bar that was mostly hidden by desktop camera
  framing but prominent from the XR dance-floor spawn.
- Restored overhead rig visibility and LED-wall clarity in XR by keeping native
  render scale, moderate foveation and normal scene semantics; mirror-ball rays
  now hit non-interactive structure and use headset-readable beam intensity.
- Replaced 11 stale and redundant camera presets with four immersive viewpoints
  aligned to the current entrance, dance floor, DJ booth, and lighting rig.
- Split the VRClub monolith into 11 focused source layers and added a content-hashed esbuild production bundle.
- Reduced static scene submissions, tiered mirror-ball reflections, and removed recurring spotlight/LED allocations.
- Added runtime tests, CI, ESLint, startup progress, accessibility improvements, vendored Babylon, and compressed avatars.

## [1.1.0] - 2026-07-29

### Added

- Self-hosted Babylon.js bundles under `js/vendor/`, removing a hard third-party
  dependency from first load. (There is deliberately no CDN fallback: a contract test
  forbids one, so an outage cannot silently change what the app is running.)
- Real-time shadow generators on the DJ key light and two truss spots, so the
  existing contact-hardening / tier plumbing finally has something to act on.
- Determinate startup progress: `init()` publishes stage progress and the splash
  screen renders a bar and a stage label.
- `js/ledPatterns.js` — the ~45 LED wall pattern functions extracted from the
  monolith into a data-driven registry.
- Per-system update methods (`updateMirrorBall`, `updateSpotlights`, `updateStrobes`,
  `updateLasers`, `updateLaserSheet`, `updateFogMachines`, …) sharing one per-frame
  context object.
- Runtime unit tests (`test/unit.test.mjs`) covering `_isSafeAudioUrl()`,
  `MaterialFactory._cacheKey()`, `InFlightRegistry.run()` and ShowDirector ramp
  resolution and movement selection.
- GitHub Actions CI running `npm run check`, `npm run lint` and `npm test`, plus a
  separate Subresource Integrity verification job.
- ESLint flat config (`npm run lint`).
- `npm run version:bump` — rewrites every `?v=` cache-busting token in one step.
- Keyboard support for the VJ, audio and settings panels: Escape to close, focus
  moved into the panel on open and restored to the trigger on close.
- `<main>` landmark and a heading hierarchy for screen-reader navigation.

### Changed

- Crowd size now responds to a runtime graphics-tier change instead of being fixed
  at load.
- The reflection probe is rebuilt at the new resolution when the tier changes.
- Spotlight pan/tilt smoothing is frame-rate independent.
- `ModelLoader` takes an explicit `maxLights` instead of falling back to a
  hard-coded `3`.
- The duplicate stream-URL control in the settings panel was removed; the audio menu
  is the single entry point.
- `startAudioStream()` and `startAudioFromFile()` share one `_playAudio()`
  implementation.
- `scripts/serve.mjs` resolves symlinks and re-asserts the document root before
  streaming a file.
- `docs/` pruned: seven self-declared archival files removed, the rest explicitly
  labelled current or archived in `docs/README.md`.
- README expanded with architecture, Quest testing and troubleshooting sections.

### Removed

- `npm run serve` (undocumented `python -m http.server` duplicate of `npm start`).
- Dead code markers: commented-out laser-sheet assignments, `void metallicPath;`,
  the duplicated `ceilingY` constant and the unused `TEX_DEBUG` flag.

## [1.0.0] - 2026-07-28

Initial documented baseline: Babylon.js 8.30.5 WebXR nightclub with the NOCTURNE
composed light show, graphics quality tiers, shared asset cache and the contract
test suite.
