# Shyft Office

A virtual office in the spirit of Gather. Walk a pixel-art office in a top-down view, or press **V** to drop into a
first-person view of the same space. Walk up to someone and a video call opens. Walk into a meeting room for a private
one. Claim a desk as your home base. Draw your own character in any pixel-art tool and wear it in the office.

## Run it

```sh
npm install
npm run dev        # server on :3001 + Vite client (open the URL Vite prints)
```

Open it in two browser windows to see multiplayer. For a single-process production build:

```sh
npm run build && npm start   # serves dist/ and the WebSocket on http://localhost:3001
```

Camera and microphone only work on `localhost` or over HTTPS. To try it from another computer, put it behind an
HTTPS tunnel (for example `npx localtunnel --port 5173`, ngrok or Cloudflare Tunnel); on a plain `http://` address
other than localhost the browser will not allow the camera, though chat and walking around still work.

## Using the office

- **The screen.** One bar runs along the bottom in both views: your picture (**Status**), the microphone, camera and
  **Share screen** buttons, **Chat**, then **Desk**, your character, Pets and plants and the Arena, then **Build**,
  **Admin** (admins) and **Keys**. Every button has a tip with its name and key. At the top left a chip says where you are
  (the area or room, with a lock and "Private" in a private room) and how many people are here; click it to open the people
  list, with the ring and wave buttons. The view switch (**Map** / **First person**) is at the top right, with a small map
  under it in first person. **Keys** (or **?**) opens a card with the keys for the view you are in; it opens by itself the
  first time you join on a browser. **Chat** is closed to begin with, showing only the last two lines and a count of what you
  have not read; **Enter** or the Chat button opens it and **Esc** closes it. The same one-line spot above the bar shows the one hint that matters now: *Press F* at a
  desk you face, *Your desk · Customize desk* on your own, or *Click to look around* in first person.
- **Meetings open by themselves.** Walk within three tiles of someone (with no wall between you) and you are in a
  conversation: you see and hear each other, fading with distance. Walk away and it closes. Anyone who comes near
  either of you joins. Your mic and camera start **off**; turn them on with **M** and **C**.
- **Private areas** (the meeting rooms) hold one meeting for everyone inside, however far apart they stand. Nobody
  outside can hear, see or read it. A room can have a size limit, or be restricted: others can **knock** and anyone
  inside can let them in.
- **Desks.** The open office has 12 desks in three pods of four, two desks facing two. Click a desk to claim it (or press the **Desk** button in the bar). **G** walks you back to your desk. You can
  **lock** your desk (only people you invite can join) and **invite** someone. By default you faintly overhear
  neighbours at nearby desks; an admin can switch a pod to *cubicle* mode, where each desk is private.
- **At your desk.** Step onto a desk space (a 3×3 block: the 3-tile desk, the chair in the middle of the next row, and the floor behind it) and it lights up with a
  strong glow and an edge in the top-down view (a "Your desk" tag too, on your own, in both views). Stay there a second and the voice and
  video view opens with your own tile and mic and camera buttons, headed "Your desk", "<name>'s desk" or "Free desk", even if you are alone, like Gather's desks; walk off and it
  closes. The same one-tile view opens when you walk alone into a meeting room (headed with the room's name). Anyone invited into a locked desk appears as a tile. Your mic and camera stay off until you turn them on. Switch the
  automatic opening off in the Desk card ("Show my video view when I'm at a desk or in a meeting room"); it is remembered on that device.
- **Screen sharing.** In a conversation, at a desk or in a meeting room, press **Share screen** in the bar and pick a
  screen, window or tab. Everyone in the same conversation sees it large above the tiles (up to three people can share at
  once; the newest is large and the others are thumbnails you can click). It goes only where your camera goes: a meeting
  room, locked desk or overheard pod neighbour never sees it. It stops with the same button (it reads **Stop sharing** while you share), the browser's own stop bar, or
  when you leave the conversation or turn on Do Not Disturb. **Full window** fills the browser window. Sharing a Chrome tab
  can include its sound, with its own mute and volume for each viewer. It needs a secure (https or localhost) address.
- **Drawing on a share.** Everyone watching a share, and the sharer, can draw on it at once. Turn on the pen (the pencil button
  on the shared screen) and drag. Each person has their own color, with a small name tag at the pen tip, and lines fade after
  a few seconds; **Keep** (the pin) holds them. **Clear mine** removes your lines, and the sharer has **Clear all** and **Let
  others draw** to switch it off. Esc puts the pen down. The sharer draws through **Open** on their banner, which shows
  their own screen large in the app (a web page can't draw over the real desktop). Ink goes only to the people who see the
  share, and nothing is stored.
- **Status.** Click your picture in the bar (the **Status** button) and pick one of nine in one click (Recent shows your last three): Available, Busy, Do Not
  Disturb, In a meeting, Focusing, Lunch, Coffee break, Away and Out for the day. **Customize** adds a note, an emoji and
  a time limit. The icon shows over your head in both views, and Lunch, Coffee break, Away and Out for the day fade your
  avatar. Do Not Disturb, Focusing and the four away statuses keep conversations from opening around you; Do Not Disturb
  and the away ones also switch your mic and camera off and stop a screen share (they stay off when the status ends:
  you are asked first). Available shows as **In a meeting** automatically while you share a screen, are in a conversation
  of three or more, or are in a private room with someone (turn it off in the Status menu). Nothing ever sets Away by
  itself. **Ctrl+U** (**⌘+U** on a Mac) toggles Do Not Disturb. People can still **ring** you (accept and you land
  next to them) or **wave**: use the buttons next to a name in the people list (click the chip at the top left to open it). They are told when you are away.
  **Go to** in the same list walks you to that person (a go-cart is put away first; any move key or Esc stops you). It goes
  round other meeting rooms and private desks, and stops at the door of the room or desk they are in: **Go in** then
  walks you in, and the server decides as usual (invited people only, locked desks). It works in both views.
- **Go-carts.** Tap **Shift** (or hold it for a moment) and a go-cart in your shirt's colour appears under you; Shift again puts
  it away. It is about twice as fast as walking, slides a little in fast turns, rolls out when you let go and bounces off walls.
  Everyone sees you drive, in both views, with tyre marks and dust in a drift (neither with your system's *reduce motion* on). It is only for
  show: meeting rooms, locked desks, calls, chat and pets work as on foot, and you are never shown on a chair while in one.
  Shift with another key (`?`, Shift+Tab, a screenshot) leaves you on foot. Joining an Arena match puts the cart away.
- **Notices while the tab is in the background.** When someone rings you, knocks at your private room or invites you to
  their desk, and this tab is behind another window or tab, you get a desktop notice and a short two-note chime, and the tab
  title shows what you missed (waves show in the title and the notice, without a chime). Clicking the notice brings you
  back to the office; it never accepts anything for you, so the Accept and Decline buttons are still waiting. Do Not
  Disturb keeps it quiet: only the tab title changes. After you join, a card asks once whether to turn desktop notices
  on; the switches (desktop notices, sound and volume, hide names, a Test button) are in the **Status** menu and are
  kept per device. Like the camera, notices need an https or localhost address, and each address asks once. Chrome tip:
  Energy Saver can freeze a tab that has been in the background for about five minutes; if notices stop, add this site
  under "Always keep these sites active" (Settings, Performance).
- **Office Arena.** Press **Arena** in the bar and **Start match** for a round-based team game played right in the office, in first
  person. Others press **Join** (from the Arena button or the banner everyone sees). Up to 10 can play, split into the
  Blue and Orange teams. The host presses **Begin** (it needs 2 players) and can **Stop** the match (everyone goes back
  where they stood), **Reset** it to round 1, and anyone can **Leave** (the red **Leave match** button in the bar does the same).
  While you are in a match the bar is slim: microphone, camera, **Leave match** (and **Arena** for the host) and **Keys**; the
  full bar is back when you leave or the match ends. Each round has a 15 s buy phase, then a 2 min
  play phase; **click** to fire, **B** opens the shop in the buy phase and hold **K** for the scoreboard. Tag the other
  team out (18 damage a shot with the free Stapler Popper; better blasters and a vest cost money) to win the round: first
  team to 5 round wins takes the match. Money comes from tags, and more from winning (some for losing). Players only
  meet each other: they are kept out of meeting rooms and other people's desks, can't build, share a screen or change
  character, and their voice is separate from the rest of the office. Everyone else keeps working, and is never hit or
  told anything private; they see team rings, tracers and a banner. Admins can switch the Arena off in the Admin panel;
  while it's off, Start match and Join are gone for everyone and the Arena panel says so.
- **Quake.** When an admin has set it up, the Arena panel has a **Play alone** button for the classic shooter, on your own: see [Quake](#quake).
- **Jam rooms.** Walk into a Jam Room (the Kitchen is one) and music starts for everyone inside, in step with each other:
  an original generated "Office Lofi" station plays by default, with no audio files, and works offline. A **Now playing**
  card shows who is listening. To queue a song, **paste a link** into the card and press Enter: YouTube links work
  (`youtube.com`, `m.youtube.com`, `music.youtube.com`, `youtu.be`, and `/shorts/`, `/embed/` and `/live/` links); only the
  video id is kept, so playlists and times in a link are ignored. Songs play through YouTube's own embedded player in each
  listener's browser, so the office never stores or re-streams any audio. The queue holds 20 songs, 3 per person; you can
  remove your own, anyone inside can **Skip**, and the station takes over when the queue is empty. Volume and mute are
  yours alone (remembered in your browser), and the music dips under voices and shared-screen sound. A song that can't be
  embedded or played is skipped with a note. Only people inside the room receive anything from it. Anyone who can build marks
  a room as a Jam Room with the **Jam Room** checkbox in the Rooms tab (only a new office starts with the Kitchen marked; an office with a saved layout in `data/layout.json` needs a builder to tick it and publish), and unmarking it stops the music for those inside.
  Marked rooms show a tint and a note mark in both views.
- **Pointing rooms.** A room marked as a Pointing Room (Meeting Room B in a new office) has a board where the people inside
  size tickets together, one turn at a time: see [Running a sizing session](#running-a-sizing-session).
- **Reservation board.** The calendar button in the bar (or **R**) opens a board for the shared test boxes (VW Box 1 to 4, OGC
  Services and Shredder; the list is a server setting, see [Settings](#settings)), over the map or the first-person view, and
  during a call. Click a free hour or drag across several and a small window opens beside them, with the board still in view and
  the chosen hours marked on it: pick how long (or until when), another start or another box, and press **Book**. It offers only
  what is free and names who has the rest; **×**, Esc or a click on empty space closes it, and from the keyboard Enter on a free
  hour and Enter again books that hour. A booking is up to 24 hours and up to 14 days ahead: it can run overnight, and starts on
  a whole hour. Everyone sees a booking the moment it is made, with the first name of whoever has it (the top row says who has
  each box now, until when, and when it is free again), and **Mine** lists yours. Bookings of one person that touch show as one
  box. Only you can cancel your own booking; cancelling removes that one booking, also inside such a box, and the rest stays. A
  booking disappears once it has ended. Times show in your own
  time zone (the board names it). Guests (people without a saved member id) can look but not book. There is no field for notes or
  ticket details on purpose: a booking is a box, a time and a first name. Bookings are kept on the server and survive a restart. A server that has the board turned off has no button, and R does nothing.
  The board also has a page of its own at `<office address>/reservations` (behind a portal, `/apps/<slug>/reservations`): the
  small **Open as its own page** link in the board's header opens it in a new tab, and the page's **Open the office** link goes
  back. It is the same board, live, and nothing else of the office, for a screen kept open beside your work. A person watching
  it does not show in People and is in no call, and the page never asks for your camera or microphone. Who books: with sign-in
  off, the member id and name this browser saved when it joined the office, so a browser that never joined can look but not
  book (the page says to join the office once with your name); guests only view. With a company portal or a provider sign-in
  you book as the account you are signed in as, and never as anyone else. When you are signed out the page shows the sign-in
  card; signing in at a provider brings you back to the office, from where the link opens the page again. A server with
  `RESERVATION_APPS=off` has the page say that the reservation board is turned off. The page is made for a computer: a narrow
  window shrinks the board, there is no phone layout.
- **Your character.** On the join screen choose *Built-in* or *Custom* (a character, or parts, from the sheets in
  `sprites/`). Built-in has hairstyles, faces, skin tones, tops, bottoms, shoes and accessories, each with colours
  where they make sense, a live front, side and back preview, and **Surprise me** for a matching random look. The
  *Outfits* tab has 20+ whole-figure costumes grouped by season (snowman, Santa, scarecrow, zombie, leprechaun and
  more, all available all year), and **Back to my character** returns to the parts underneath. Members' characters
  are saved on the server and follow them to any device; guests' stay in their browser. Custom sheets are unchanged.
- **Pets and plants.** Open **🐾 Pets** to adopt a pet (a cat, dog, rabbit or bird, in three colors, with a name) and
  to grow up to 3 plants (sunflower, tulip, cactus, fern) at your claimed desk. Your pet follows you around, and naps at
  your desk (or the pet corner near the entrance) while you're away, in a match or in a Jam Room. Anyone, guests included,
  can stand next to a pet or plant and press **X** (or click it) to **Pet**, **Feed**, **Play** or **Water**; everyone
  nearby sees the reaction. Pets are happy for 2 hours after any care, then content, and a little sleepy and hungry after
  a day without any. Plants grow from Seedling to Sprout, Bud and Bloom over 1, 3 and 5 days of watering, and droop a
  little after a day without water. Nothing ever dies, shrinks or runs away. When you come back, the panel tells you who
  looked after them while you were gone. Pets and plants are members' own: guests can look after them but not own one.

### Controls

| | Top-down | First person |
|---|---|---|
| Move | WASD / arrows | W/S forward/back, A/D strafe |
| Look | n/a | mouse (click to lock): look around, up and down to about 60°; ←/→, Q/E turn |
| Go-cart | Shift gets you in, Shift again puts it away (in a match, hold Shift to run) | the same |
| Drive it | WASD / arrows give the direction | W gas, S brake and reverse; mouse, A/D, ←/→ or Q/E steer |
| Jump | Space | Space |
| Switch view | V (or the Map / First person switch) | V (or the switch) |
| Move between the bar's buttons | Tab, Shift+Tab (Space or Enter presses the focused one) | Tab, Shift+Tab (not while the mouse is locked) |
| Keys card | ? or the Keys button | ? or the Keys button |
| Chat | Enter (to *Nearby* or the whole office); right after a reconnect a line waits in the box for a moment; a line for the people nearby waits there when nobody is near any more, until someone is or you pick *Office* (Shift+Tab, then Enter) | Enter |
| Mic / camera | M / C | M / C |
| Desk | click a desk · G takes you to yours | F opens the desk in front of you · G |
| Walk to a person | people list: Go to (Stop, any move key or Esc ends it) | people list: Go to; the view turns to face the way |
| Look after a pet or plant | stand next to it: X or click, then 1–3 | stand next to it: X or click, then 1–3 |
| Pointing board (in a Pointing Room) | P (or the cue's button) | P |
| Reservation board | R (or the calendar button) | R |
| Do Not Disturb | Ctrl/⌘+U | Ctrl/⌘+U |
| Close the open panel | Esc (one at a time: Status, Pets, Arena or Admin, the Keys card, the people list or chat; focus goes back to its button) | Esc |
| Zoom | +/- or scroll | n/a |
| Arena (in a match) | overview only: no moving or firing | click fires · B shop · hold K scoreboard |
| Quake (played alone) | the game's own keys and mouse; Esc frees the mouse; Ctrl+Backspace goes back to the office (Ctrl+Delete on a Mac, the same key) | the same |

With a bar button focused by Tab, Space and Enter press that button (they do not jump or open chat); walking, **M**, **C**, **G**, **V**
and the other letter keys still work, and Esc puts the focus back in the game. Click a button with the mouse and the keys are the
game's again at once.

Looking up and down is mouse only. "Invert mouse up/down" is in the "Click to look around" hint. The interface font (Inter) is
bundled with the app, so the page asks no outside font service for anything.

### Quake

The Arena panel can also offer **Quake**: the classic shooter, played alone, with free levels from LibreQuake. Press **Play alone**
and the game fills the window. Your call goes on while you play: people still hear you and you still hear them, and the strip
along the top has your microphone and camera buttons. Nothing about playing is sent to the server or shown to anyone else. The
button is there only when an admin of the server has set the game up, also while the Arena is switched off, and not while you are in
a match (landing in one closes the game).

- **Set it up** (whoever runs the server): `npm run quake:setup`. It downloads about 55 MB, checks every file against a
  checksum, and puts them in `quake/` in the repository (git ignores it; `QUAKE_DIR` picks another folder). Run it again and it
  says it is already set up and downloads nothing. The server reads the folder when it starts, so restart it afterwards; to
  take the game away, remove the folder and restart. A browser downloads the files the first time someone plays and keeps them in its cache storage (a plain `http://` address has none, so there they are fetched each time).
- **Nothing of the game is in this repository**, and none of it is id Software's data: the levels, models and sounds are
  LibreQuake's, made from scratch. Quake is a trademark of id Software.
- **Saves** (saved games and the game's settings) stay in the browser that made them. **Download saves** puts them in one file,
  **Load saves** reads such a file back (all of it or none, after asking once) and starts the game again; use them to move
  saves to another browser. The game's settings are kept when a level starts, a
  save is loaded or you quit in the game's menu; a change made just before **Back to office** may be lost. If the browser keeps no database for the page, the game still plays and the saves last until you
  close it.
- **Going back:** the **Back to office** button, Ctrl+Backspace (Ctrl+Delete on a Mac, the same key), or quitting in the game.
  The game is then removed, so its sound and processor use end. Esc frees the mouse and does nothing else to the office.
- **Safety.** The game runs in a sandboxed frame with an origin of its own. It cannot read the office's storage or use the camera
  and microphone. The frame's page rules stop it fetching anything, and the engine is started without WebRTC (the one thing those
  rules do not cover). The frame could still try to go to another page (the engine has a command for it); the office then closes
  the game, and what the game's page sends goes over a private line it is given with the start, which a page it is sent to does not
  have, so nothing such a page says is kept. Only saved games (`fte/*.sav`) and the one settings file (`id1/fte.cfg`) are ever kept, never another command file. The page
  carries its own script and the office hands it the engine, the files and the saves in one message, so it asks for nothing
  after the page, and the office is told about each new save. The office page's own headers are unchanged; everything under
  `/quake/` except `index.json` carries stricter ones.
- **Credits and licences.** The engine is [FTEQW](https://github.com/fte-team/fteqw/tree/c781d13255ce72fcd24e47567244f970e1ba7c50) (GPL-2.0) and the game
  data is [LibreQuake](https://github.com/lavenderdotpet/LibreQuake/tree/v0.09-beta) (BSD-3-Clause; its game logic GPL-2.0). Both
  are fetched by the setup and are not part of this repository. The **Credits** button in the game's strip shows them with
  links to the exact source and the licence texts the server ships.

## Making your own characters

Draw a 4×4 sprite sheet in any pixel-art tool (Aseprite, Piskel, LibreSprite, …), following
[`sprites/FORMAT.md`](sprites/FORMAT.md):

```sh
npm run sprites:template                 # writes a guide sheet to paint over (sprites/template.png)
npm run sprites:template -- --size 16    # options go after the --; 16px frames instead of the default 32
npm run sprites:check sprites/mine.png   # tells you exactly what is wrong, or prints OK
```

Put `mine.png` (and an optional `mine.json` with `{ "name": "...", "layer": "full", "author": "..." }`) in `sprites/`,
then restart the server, or press **Reload sprites** in the admin panel. `sprites/robot.png` is an example. 32px frames are
recommended (16px sheets still work and are shown doubled). Sheets can be a whole character, or parts (body, bottom, top, hair, accessory) that stack.

## Building the office

Any member can rearrange the office. Press **B** (or the **Build** button) to open build mode:

- Pick a floor, a wall or a piece of furniture in the panel and click or drag on the map. Click a piece to select it,
  drag it to move it, **R** to turn it, **Delete** to remove it. **Ctrl/Cmd+Z** undoes, 100 steps.
- The **Rooms** tab drops in a ready-made meeting room or desk pod, or lets you paint your own: a *meeting room* is
  private (only the people inside see and hear each other), an *open area* is just a name, and a *desk pod* groups desks
  people can claim. The **Spawn** tool sets where people appear. Desk claims follow a desk when you move it.
- Your changes stay in your own draft (saved on the server) until you press **Publish**; then everyone sees them within
  a couple of seconds, and the last 10 versions can be restored from **History**. If someone published while you were
  editing, your changes are merged with theirs; where you both changed the same thing you choose whose to keep.
  Publishing is blocked, with the problem outlined in red, if (for example) the spawn point is walled in or a room
  cannot be reached.
- **Custom** adds your own furniture and objects from a sheet you draw: see [`objects/FORMAT.md`](objects/FORMAT.md)
  (`npm run objects:template`, `npm run objects:check`). In first person they are solid boxes.
- The **Items** tab holds about a hundred ready-made items in nine groups (desks, chairs, computers and desk items, shelves,
  decorations, wall decor, floor art, odds and ends, and seasonal ones), with a season filter and a search box. Desk items
  stand on a desk, wall decor hangs on a wall, floor art lies flat and can be walked on: see [Furnishing the office](#furnishing-the-office).
- Guests (people without a saved member id) cannot build. An admin can switch building off for everyone else in the
  Admin panel.

The published office is saved in `data/layout.json` (the current version and the nine before it), each member's draft
in `data/drafts/`, custom objects in `data/objects/`, and items made in the studio in `data/items/` (drafts in `data/studio/`). `tools/e2e/cdp.mjs` is a small Chrome driver that was used to
check all of this in a real browser.

## Running a sizing session

A Pointing Room is a meeting room where the people inside size tickets together on a board of columns (1, 2, 3, 5, 8 and
on), one person's turn at a time. The board is a layer over either view, so a call goes on while you point, and you can
press **V** to change view at any time.

1. **Mark a room.** Anyone who can build ticks **Pointing Room** in the Rooms tab and publishes (a room is a Jam Room or a
   Pointing Room, not both). Only a new office starts with Meeting Room B marked; an office with a saved layout in
   `data/layout.json` needs a builder to tick it. Marked rooms show a diamond and a tint in both views. Unticking a room ends
   its session and keeps the report for 12 hours.
2. **Walk in.** A bar at the bottom left shows the room's state; press **P** or **Pointing board** to open the board.
   Only the people standing inside the room are sent the board. After 3 seconds in the room you are listed and take part;
   guests take part but cannot start or host a session.
3. **New session.** Whoever presses it is the host. The host can **Load sample tickets** (30 of them), add tickets one by
   one, or **Import CSV**: pick a Jira or Linear export, or drop the file anywhere on the page. A preview lists the rows
   with checkboxes (rows with no title are left out), then sends them; a session holds up to 500 tickets and a file up to
   20 MB. Descriptions come along and open from the ticket.
4. **Discard or Start.** Before the start the host (or an office admin) can **Discard** a session that was set up wrongly:
   nothing is kept. The host turns people on or off and presses **Start**; the top ticket is placed in the first column
   and the first person on the list gets the turn.
5. **Turns.** On your turn you drag the top ticket into a column, a gap between columns (a new column) or back to the
   queue, then press **End turn**. Everyone sees it move once the server has placed it. Tickets open for details, a tag
   and comments. The host can skip a turn or a person, switch stack mode (only the top ticket can be picked up), and hand
   over hosting; a host who has been out of the room for 2 minutes hands it to the person whose turn it is.
   **Turn time.** A small time sits next to each name: how long that person has held the turn so far. It counts up on the
   person whose turn it is, stops at once if they leave the room, and is the same for everyone.
6. **End.** The host (or an office admin) presses **End session** and confirms. The board stays open and turns into the
   results: the totals (tickets sized, points, time, people), each column with its tickets and points, the tickets left in
   the queue, and a small **Turn time** list at the bottom (each person's time and tickets placed). It is plain text, with no
   colours or medals. If you had typed a comment in a ticket's details, it stays on screen with "Not sent: the
   session ended" and a **Close**.
   - **Fix the points.** The host can change the scale (Fibonacci, powers of 2, T-shirt, linear) and type a different
     number of points for any column. The totals change when the server has saved it, for everyone.
   - **Export CSV and Copy.** **Export CSV** downloads the sized tickets (`ID,Title,Column,Points,Tag`, one row each) with
     the points as they are now. **Copy** puts the same list on the clipboard as plain lines (`KEY  Title  points`).
   - **New session.** The host presses **New session**. When tickets were left in the queue, **New session with N tickets
     left** starts the next one with those tickets, their tags and the Jira address (no column, points or comments).
   - **Recent sessions.** A **Recent sessions** button in the board's header lists the room's ended sessions, newest first
     ("14:05 · 12 tickets · 47 points"). **Open** shows that session's results in place of the board and **Close** brings the
     board back. It works after you walk out and back in, and after a new session has started. A report is kept for 12 hours.
   - **Who sees the results and turn times.** The people who were on the list when the session ended, and office
     admins, for those 12 hours. Someone on that list who walks back in after the end sees the results again; anyone
     else sees "No session yet".
     Only the host can change the points.

While the board is open the call panel shrinks to one row of small video tiles above it, so the people you talk to stay in
view (alone in the room, there is no row). Closing the board brings the usual panel back; the call is not interrupted.

Keys while the board is open: you do not walk and typing never moves you; **Tab** moves between the board's buttons;
**V** switches the view, **M** and **C** still switch your mic and camera; **Esc**, **P** or the **✕** close the board and
give walking back. The board sits between the place chip and the hint line over the bar, so the bar (mic, camera, Share screen), the view switch and the small map stay usable while it is open; whatever it does sit on (the office chat, the Keys card) stays behind it while it is open. A screen share shows as
a bar in the call panel ("Ana is sharing · Show"); **Show** closes the board and brings the share back.

## Customizing the look

The office's look is data in the layout, on top of what the builder places, and it never changes where anyone can walk.

- **Themes.** The **Themes** tab in build mode restyles the whole office in one click: Warm Studio (the original, and what every
  existing office keeps until someone picks another), Scandinavian, Industrial Loft, Cozy Cabin, Night Mode, Garden Atrium,
  Retro Arcade and Space Station. A theme sets the floors and walls, the ceiling, built-in furniture, label colors and the tint of
  first-person light. Everyone sees it after the next **Publish**.
- **Finishes and colors.** The **Floors** and **Walls** tabs offer 29 floor and 22 wall finishes in groups (wood, tile, stone and
  concrete, carpet, outdoor; paint, wallpaper, brick, panels…), each in the theme's color or one of 24 swatches, with a search box.
  A theme-color finish follows theme changes; a swatch color stays. Windows, whiteboards, shelves and counters keep their own art.
  Painting is looks only: walls still block and floors never change who can walk where. An office holds at most 94 different
  painted finishes at once. `npm run finishes:sheet` writes `out/finishes.png`, a contact sheet of every finish to check by eye.
- **Room styles and kits.** In the **Rooms** tab a room can take its own **Style**, which overrides the office theme inside it
  (floor, ceiling, the inside face of its walls and the light, blended over about a tile when you walk in). The **Kits** tab
  stamps a finished little room in one step: lounge, library corner, boardroom, café, game room, quiet booth, studio and garden
  nook. A kit replaces what is under it, and one undo takes it back.
- **Customize desk.** A member who holds a desk can change how their own desk space looks (a desk and chair of the same size, a
  computer, up to six small things on the desk, one rug and a floor finish) with **Customize desk** on the "Your desk" cue, also
  while building is off. Everyone sees it while the desk is theirs; it is saved with the member and comes back with their next
  desk. Builders see their own version of the desk, with a note, in build mode.
- **Seasonal touches and time-of-day light** are switches under the theme cards, both off by default. Seasonal touches add frost,
  blossom, sun or leaves to windows and a garland, bunting, vines or leaves along plain walls, following the server's date.
  Time-of-day light warms and dims first person with the server's clock (never darker than 70%); the top-down view does not change.
  Set `OFFICE_FAKE_DATE` and `OFFICE_HEMISPHERE` (see Settings) to check them.

## Furnishing the office

- **Where things go.** Pick an item in the **Items** tab and click: floor items take tiles, **desk items** (a lamp, a mug) stand
  on whatever desk is under the pointer, **wall decor** (a poster, a clock) hangs on the wall face nearest the pointer, and
  **floor art** (a rug, a mat) is laid flat, can overlap and can be walked on. **R** turns the item before you place it or after
  you select it. Moving a desk takes its items with it; deleting a desk or a wall piece takes what is on it.
- **The studio.** **New item** opens a window with a parts list, a first-person preview you can turn, a top-down preview, and the
  properties. Build an item from boxes, planks, posts, sheets and slabs (up to 24 parts, in steps of 0.05 of a tile), name it,
  pick its group and where it goes, and **Save**. It appears in the catalog for everyone with your name on it. Anyone can open an
  item and **Save as copy**; only its maker or an admin can change or delete it. A half-made design is kept on the server and is
  back when you open the studio again. The file format, and a checker you can run outside the app, are in
  [`items/FORMAT.md`](items/FORMAT.md) (`npm run items:template`, `npm run items:check`).
- **Changing an item that is placed.** Copies that still fit take the new look at once; a copy that can no longer fit where it
  stands keeps the old one, and the studio tells you how many.
- **The AI helper (optional).** The studio can ask an AI service for a first draft from a few words or a picture. It is off
  unless an admin sets it up and switches it on. Set `ITEM_AI_KEY` (the key for the service) and restart the server; optional
  `ITEM_AI_MODEL` (default `claude-sonnet-5-5`), `ITEM_AI_URL` (a different base address; the default is the public Anthropic API)
  and `ITEM_AI_TIMEOUT_MS` (default 60000). Then an admin turns on **Item helper** in the Admin panel. Without a key the switch is
  disabled and the helper box in the studio says it isn't set up. **What is sent where:** what a builder types, and a picture if
  they choose one, goes from their browser to this server and from this server to the service. The key never leaves the server.
  The office does not log or keep the request or the reply; a draft is only saved if the builder presses Save, after checking and
  changing it, and every draft is clamped and validated before the builder sees it.

## Admin

Start the server with a secret and open the app with it in the URL:

```sh
ADMIN_TOKEN=letmein npm run dev     # then open http://localhost:5173/#admin=letmein
```

Admins get an **Admin** button: switch desk pods between ambient and cubicle, choose who may walk into restricted
rooms, and reload sprites. There are no accounts yet: anyone with the link and token is an admin, and a "member" is
just a browser (its id is kept in local storage, which is what keeps your desk yours).

Desk claims, pod modes and room allow-lists are saved in `data/office-state.json`. (When the office was redesigned, that
file moved to version 2 and every old desk claim was released once; each former holder is told when they next join. With the
builder it moved to version 3: claims are kept, now named after the desk they belong to.)

Pointing Room sessions are saved in `data/pointing/`, one file per session (`<session id>.json`). A session that has
ended is kept for its report and deleted 12 hours after it ended. A file the server cannot read is renamed
`<id>.unreadable-<time>.json` and deleted 12 hours later. A file written by a newer version of the office is left
untouched (that version tidies it when it runs again), and the server starts without it. The files hold member ids and
ticket text, so treat `data/pointing/` like the rest of `data/`: delete the folder to forget every session and report.

## Signing in

Sign-in is **off** by default: anyone who can open the office's address walks in, and a "member" is a browser, as
described under Admin. Nothing below changes that until you set `SIGN_IN=oidc` or `SIGN_IN=portal`.

There are two ways to sign in, and the office uses one at a time. `SIGN_IN=oidc`, described here, makes the office talk to
an OpenID Connect provider itself. `SIGN_IN=portal` (see Behind a company portal, after this section) is for an office
that sits behind a company portal which signs people in and passes each request on. `SIGN_IN` is `oidc`, `portal` or `off`,
and the settings of a way are only for that way:

- `SIGN_IN` unset (or empty) while any sign-in setting is present (`OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`,
  `SESSION_SECRET`, `SHYFT_PORTAL_ISSUER`, `SHYFT_PORTAL_JWKS_URL`, `SHYFT_APP_AUD`, `PORTAL_ADMIN_ROLE`): the server
  refuses to start, with one line naming those settings. Otherwise an office that looks protected would run open.
- `SIGN_IN=off` written out starts without sign-in and ignores the other sign-in settings: that is a choice, so it is not
  refused. The start line then says `sign-in off` and names the settings it ignores.
- The settings of both ways at once (for example `SIGN_IN=oidc` with `SHYFT_APP_AUD`): the server refuses to start, with
  one line naming the settings that do not belong.

With `SIGN_IN=oidc`, people sign in with their company account through an OpenID Connect provider before they
can enter. Switch it on with five settings (see Settings): `SIGN_IN=oidc`, `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`,
`OIDC_CLIENT_SECRET` and `SESSION_SECRET`, plus `PUBLIC_URL`, which is required then.

- **What people see.** Someone who is not signed in meets one small card over the dimmed office, with one button, "Sign in
  with Shyft", that goes to the company sign-in page. Back from there they go on to the join card; the big character card
  never shows first. The same card, with its own words, comes back when a sign-in was cancelled or did not work ("Try
  again"), after signing out, and when the provider cannot be reached (pressing Sign in then leads back to the card with
  "Sign-in is unavailable, try again in a minute", not to a bare page). Someone the provider itself refuses, for example
  because they are not in the group that may use the office, sees the provider's own page and does not come back to the
  card by themselves. After a restart or a lost connection the page
  reconnects; the card shows only when the office says the person is no longer signed in.
- **Who you are.** Your member id is your company account's id, so your desk and your look follow you to any browser.
  The name others see starts as your account name; you can change it on the join card. A page can no longer choose its
  own id, and there are no guests while sign-in is on.
- **How long it lasts.** A sign-in lets you connect for 12 hours. It is checked when a connection opens; an office you
  are already in is never cut off because it ran out. A restart does not sign anyone out (the sign-in is a signed cookie,
  nothing is stored on the server), but changing `SESSION_SECRET` signs everyone out.
- **Signing out** is the last button on the Character screen (the Character button, in either view). One press signs you
  out, also during a call: the call ends, your camera, microphone and share go off, and the card says you are signed out.
  It leaves the office only, not the company account, so signing in again may not ask for a password. The admin key (see
  Admin) still works on top of sign-in.
- **When the sign-in runs out during a call** (the cookie is gone, or a day has passed), the call is never cut. One notice
  says so: "Your sign-in has run out. Your call goes on. Until you sign in again, new pictures don't load, and building,
  the studio and uploads don't save." Its button, "Sign in (new tab)", signs in in a new tab, which then says to go back
  to the tab with the call and does not put up the join card. The notice goes when the office answers well again, and it
  is shown again when you come back to the tab while the sign-in is still over.
- **A saved name and look** count only for the account that saved them: someone else who signs in on the same browser
  starts from their own account name, not the first person's name and look. (A name and look saved before sign-in was
  switched on still count for whoever signs in first on that device.)
- **Staying in and removing someone.** An open page is asked to sign in again after 1 day, never during a call (the notice
  above shows instead, and the page asks once the call ends: quietly back in if the person signed in again, else the
  card). Disabling an account at the provider stops new sign-ins only. A page that is open stays in for up to a day after
  the person signed in (longer if they are in a call then), and for the first 12 hours it can also reconnect, even after a
  restart or a release. To remove someone now, disable their account at the provider, change `SESSION_SECRET`, then
  restart the office: every page must sign in again, which the others can and the removed person cannot. This interrupts
  everyone: each page goes to the sign-in card and every call ends. Signed-out sign-ins are remembered in memory only, so
  after a restart a copied cookie works again until its 12 hours end.
- **Limits.** The sign-in routes allow 120 requests a minute per address.
- **Starting fresh.** Ids change when sign-in is switched on, so desks claimed before belong to the old browser ids. Use a
  fresh data volume when you switch it on.

**Setting up the provider.** Create an OAuth2/OpenID provider with a confidential client and:

- redirect URI `<PUBLIC_URL>/auth/callback`, matched strictly;
- subject mode **based on the user's UUID** (any other mode is refused with a page saying so, and one log line);
- **"Include claims in id_token" on** (otherwise everyone shows as "Shyft colleague");
- scopes `openid profile`, and a signing key set (RS256);
- copy the issuer URL exactly as the provider shows it, trailing slash included, into `OIDC_ISSUER_URL`.

**Trying it locally.** `npm run fake-issuer -- --port 3399 --redirect http://localhost:3321/auth/callback` starts a
pretend sign-in provider on `127.0.0.1` with a page of test users, and prints the settings to start the server with. It is
for trying and testing only: never use it in production. The office's page comes from `dist/`, so run `npm run build` and
start the office with `npm start`: under `npm run dev` Vite serves the page without the sign-in tag in it, so the page
does not know people sign in at a provider and cannot sign in there.

## Behind a company portal

Some companies run their apps behind one portal that signs everyone in and passes each request on to the right app. The
office can run like that. The portal signs people in and sends a signed token, good for 60 seconds, with every request;
the office checks it and takes the person from it. Everything else in the office works as before. It is off unless you set
`SIGN_IN=portal`, and it is the other way to sign in, not an addition to `SIGN_IN=oidc` (see Signing in).

**Setting it up.** Register the office at the portal under a name, here `office`, so people open it at
`https://portal.example/apps/office/`. Then start the office with:

```sh
SIGN_IN=portal
SHYFT_PORTAL_ISSUER=https://portal.example                  # the portal's address, as its tokens name it
SHYFT_PORTAL_JWKS_URL=https://portal.example/<where the portal publishes its keys>
SHYFT_APP_AUD=office                                        # the name you registered
PORTAL_ADMIN_ROLE=office-admin                              # optional, see below
```

The first three are required: a missing or bad one stops the server at start, with a line that names it. The portal may pass
requests on as `/apps/office/...` or with that part taken off; the office answers both ways, for the page, the pictures,
the API and the socket. `PUBLIC_URL` is not needed.

- **Everything needs the portal's token.** Except `/health`, `/ready` and `/.well-known/app-roles`, every request needs
  `Authorization: Bearer <token>`, the page and its files included, also when someone reaches the office's own address
  instead of the portal's. The token is read from that header only, never from the address. Without a good token the answer
  is 401 (for a page request, one plain line). A good token is signed by a key in the portal's key set (RS256, RS384, RS512,
  ES256, ES384 or ES512; the office keeps the set an hour), names the portal as issuer and `SHYFT_APP_AUD` as audience, has
  an end time, and carries the account's `user_id` as a UUID. If the office cannot read the key set it answers 503, not
  401, so that nobody is told to sign in again because of the portal's trouble. A socket is checked when it opens: a
  connection that is open stays open when its 60-second token runs out. `/.well-known/app-roles` lists the roles for the
  portal's form: `member`, and the admin role when `PORTAL_ADMIN_ROLE` is set.
- **Who you are.** Your member id is the account's `user_id` and your name is the account's name ("Shyft colleague" when
  it has none, or only an address). The join card shows the name as text: the page cannot change it or the id, which
  differs from `SIGN_IN=oidc`, where the name can be edited. Email, groups and the token's own ids are never kept, shown or
  logged; a refused token is logged as one word, at most once a minute. Ids change when this is switched on, so use a fresh
  data volume.
- **When the sign-in ends.** The portal closes the person's connection. The page then shows one card, in both views:
  "You're signed out of the office. Sign in again to come back." with a button that loads the page again (the portal does
  the signing in); or, when the person's access changed, "Your access to the office has changed. Open it again to
  carry on." It does not keep trying to reconnect. Ten minutes before the end the page shows a notice: "Your sign-in ends
  in 10 minutes. You'll be asked to sign in again, and a call you're in will end." A sign-in ending does end a call: the
  card switches the camera, microphone and screen share off. The notice needs the end time that comes with a browser
  sign-in; a personal access token has none, so there is no notice, and the office's longest stay of one day applies.
- **Admin.** `PORTAL_ADMIN_ROLE` is optional. People whose role at the portal (`app_role`) is exactly that are admins;
  unset, no role gives admin. It cannot be `member`. `ADMIN_TOKEN` works as before.
- **Limits.** The portal sends no visitor address, so `MAX_SOCKETS_PER_ADDRESS` (default 100) and the limit on character
  lookups count per signed-in person, not per address, and `TRUST_PROXY` does not matter for them. One person with 100
  tabs open is refused with 429 on the 101st.
- **One web address for every app.** Every app behind the portal is served from the portal's address, so the browser
  treats them as one site. A page of another app (or a flaw in a script of one) can open the office's socket and API as
  the signed-in person, read what the office keeps in that browser, and use the camera and microphone permission that was
  given. The office puts its own name in front of what it stores in the browser (`/apps/office:`), so apps do not trip over
  each other's names. That is tidiness, not a wall, and it comes with choosing the portal over `SIGN_IN=oidc`.
- **The item helper.** The studio's item helper waits up to 60 seconds for its answer by default. A portal that cuts
  requests at 60 seconds cuts first, so set `ITEM_AI_TIMEOUT_MS=50000` behind one.

**Trying it here.** `npm run fake-portal` starts a pretend portal on `127.0.0.1` with two test users. It signs people in,
passes requests on with a signed token and can break its tokens on purpose; it is for trying and testing only, never for
production. The office's page comes from `dist/`, so build it first:

```sh
npm run build
npm run fake-portal -- --port 3400 --target http://127.0.0.1:3321   # prints the settings below and a personal token
SIGN_IN=portal SHYFT_PORTAL_ISSUER=http://127.0.0.1:3400 SHYFT_PORTAL_JWKS_URL=http://127.0.0.1:3400/.well-known/jwks.json \
  SHYFT_APP_AUD=office PORT=3321 DATA_DIR=/tmp/office-try npm start
```

Then open `http://127.0.0.1:3400/login?as=alex` and the office at `http://127.0.0.1:3400/apps/office/`. `npm run fake-portal`
prints the controls that end a sign-in, change a role, restart the portal and so on; `--strip-prefix` makes it pass
requests on without `/apps/office`.

**Load check through a portal.** `npm run bots` can join an office behind a portal with the credential in the
environment (a command line shows in the process list; the tool never prints either value). Set one of the two:

```sh
OFFICE_BOTS_TOKEN=<the personal token the pretend portal printed> \
  npm run bots -- --url ws://127.0.0.1:3400/apps/office/ws --count 25 --groups 5x5
OFFICE_BOTS_COOKIE='<name>=<value>' npm run bots -- --url wss://portal.example/apps/office/ws --count 25 --groups 5x5
```

A token is sent as `Authorization: Bearer <token>`, a cookie as the `Cookie` header, and `Origin` is the address's own
origin. Every bot is then the same person, with the account's name and id, but they still count as separate players and
the check of who is linked to whom works as usual. The office counts all of them as one person for
`MAX_SOCKETS_PER_ADDRESS`, so more bots than that are refused (the tool says so; a portal may show the 429 as a 502).
`--pets` and `--door` are refused in this mode, because they depend on bots being different people.

## Settings

| Variable | What it does |
|---|---|
| `PORT` | Server port (default 3001; empty counts as unset; `0` picks a free port) |
| `DATA_DIR` | Where saved state lives (default `data/` in the repository). A relative value resolves against the folder the server is started from, not the repository. The folder is created if missing; if the server cannot write to it, it stops at start with one line naming the folder |
| `SPRITES_DIR` | The folder of character sheets (default `sprites/` in the repository). When set, it must already exist |
| `START_OFFICE` | The office a new server starts with: `default` (also when unset or empty) or `big` (72x48 tiles, 17 rooms, 32 desks). Read only when the data folder has no office yet: the first start saves one there, and from then on the setting changes nothing. The start line says `new office big` when it was used |
| `PUBLIC_URL` | Optional: the address people open the office at, such as `https://office.example`. It must start with `http://` or `https://` and carry no user name, password, query or `#` part. Shown in the start line, and its origin is accepted like an entry in `ALLOWED_ORIGINS` |
| `TRUST_PROXY` | Optional, off by default: which reverse proxies the server believes when they say who the visitor is (the `X-Forwarded-For` header). `1`, `true` or `private` = loopback and private addresses; or a comma list of IP addresses and ranges such as `10.0.0.0/8`. It decides whose address the two per-address limits count: character lookups and open connections (`MAX_SOCKETS_PER_ADDRESS`). Behind a proxy with it off, every visitor looks like the proxy's one address, so the whole office would stop at 100 open connections. Set it only behind a proxy you control: with it off the header is ignored, so a visitor cannot pose as someone else |
| `LOG_NAMES` | `1` (default when you run it yourself) puts display names in the join, leave and flood lines of the log; `0`, `false` or `no` logs ids only. The image sets `0` |
| `APP_REVISION` | The build the server reports in `/health` and its start line (default `unknown`; up to 64 letters, digits, dots, dashes or underscores). The image sets it from its `GIT_SHA` build argument |
| `ADMIN_TOKEN` | Enables the admin role for `#admin=<token>`: the part after `#` is not sent to the server or written in a proxy log, and the page takes it out of the address and remembers it for this tab (`?admin=<token>` still works) |
| `SIGN_IN` | `oidc`, `portal` or `off`. `oidc` and `portal` switch sign-in on, each its own way (see Signing in and Behind a company portal). Unset or empty, with none of the sign-in settings present, leaves it off (the default). Unset or empty with any sign-in setting present refuses to start, with one line naming them. `SIGN_IN=off` written out starts without sign-in and ignores the other sign-in settings. The settings of both ways at once refuse to start. With `oidc`, `PUBLIC_URL` is required and must use `https://` (`http://` only on `localhost`, `127.0.0.1` or `[::1]`) |
| `OIDC_ISSUER_URL` | With `SIGN_IN=oidc`: the provider's issuer URL, copied exactly (trailing slash included). `https://`, or `http://` only on a loopback host |
| `OIDC_CLIENT_ID` | With `SIGN_IN=oidc`: the client id the provider gave the office |
| `OIDC_CLIENT_SECRET` | With `SIGN_IN=oidc`: the client secret. Never shown in the log |
| `SESSION_SECRET` | With `SIGN_IN=oidc`: the key that signs sign-in cookies, at least 32 characters (for example `openssl rand -hex 32`). Changing it signs everyone out. Never shown in the log |
| `SHYFT_PORTAL_ISSUER` | With `SIGN_IN=portal`, required: the portal's address, exactly as its tokens name it as issuer. `https://`, or `http://` only on a loopback host; no user name, password, query or `#` part. Its origin is also accepted as the origin of pages, as an entry in `ALLOWED_ORIGINS` |
| `SHYFT_PORTAL_JWKS_URL` | With `SIGN_IN=portal`, required: the address where the portal publishes the keys its tokens are signed with. Same rules as the issuer. The office keeps the set an hour and asks again for a key it does not know (at most every 30 seconds); while it cannot be read, requests that need a check get 503 |
| `SHYFT_APP_AUD` | With `SIGN_IN=portal`, required: the office's name at the portal (1 to 63 lower-case letters, digits or dashes, not starting with a dash). Tokens must name it as audience, and the office answers under `/apps/<it>/` as well as at the root |
| `PORTAL_ADMIN_ROLE` | With `SIGN_IN=portal`, optional: the portal role (`app_role`) whose people are admins, 1 to 64 plain characters and not `member`. Unset, no role gives admin. `ADMIN_TOKEN` works either way |
| `ALLOWED_ORIGINS` | Optional: comma-separated web origins such as `https://office.example.com`. The server accepts connections only from pages on its own address (any local port when it is reached on `localhost`); a page from anywhere else is refused and logged once. Set this when a reverse proxy rewrites the `Host` header, or every visitor is refused |
| `FRAME_ANCESTORS` | Optional: other sites that may show the office in a frame, such as a company portal: web origins separated by spaces, each `http://` or `https://`, a host and an optional port (`https://portal.example`; no path, query, wildcard or user name). Unset, only the office's own pages may frame it |
| `MAX_SOCKETS` | The most connections open at once, from everyone together (default 500; a whole number from 1 to 10000). One more is refused with 503 and the page tries again later |
| `MAX_SOCKETS_PER_ADDRESS` | The most connections open at once from one address (default 100, as a whole company can sit behind one address; 1 to 10000). One more is refused with 429. Behind a proxy, set `TRUST_PROXY`, or every visitor counts as the proxy's address. With `SIGN_IN=portal` it counts per signed-in person instead (the portal sends no address), and `TRUST_PROXY` does not matter for it |
| `QUAKE_DIR` | The folder `npm run quake:setup` fills (default `quake/` in the repository; a relative value resolves against the folder the server is started from). Missing or empty = the game is not offered. Read when the server starts |
| `ITEM_AI_KEY`, `ITEM_AI_MODEL`, `ITEM_AI_URL`, `ITEM_AI_TIMEOUT_MS` | Optional: the service behind the studio's item helper (see Furnishing the office). Without a key there is no helper. The helper waits 60 seconds for an answer by default (`ITEM_AI_TIMEOUT_MS=50000` behind a portal that cuts requests at 60 seconds) |
| `OFFICE_FAKE_DATE` | Optional: an ISO date-time such as `2026-12-20T21:30:00`. The server's clock starts there and then runs on normally, to check seasonal touches and time-of-day light |
| `OFFICE_HEMISPHERE` | `north` (default) or `south`: which way the seasons run |
| `TURN_URL` | Optional TURN relay for people behind strict firewalls: one address, or several separated by commas (such as `turn:relay.example:3478,turns:relay.example:5349`), each starting with `turn:`, `turns:`, `stun:` or `stuns:` (with `TURN_SECRET`, only `turn:` or `turns:`). A `turn:` or `turns:` address needs a login, `TURN_USER` and `TURN_PASS` or `TURN_SECRET`; without one browsers refuse every call, so the server does not start. Calls go directly between browsers over public STUN otherwise |
| `TURN_USER`, `TURN_PASS` | One fixed login for the relay, the same for everyone: both required with a `turn:` or `turns:` address in `TURN_URL` unless `TURN_SECRET` is set, and not together with it |
| `TURN_SECRET` | Optional: the relay's shared secret (see Deploying, Calls). With it set, everyone who connects gets their own login for `TURN_URL` that stops working after `TURN_TTL_S`, and an open page is sent a new one every half of that time; `TURN_URL` is then required and `TURN_USER`/`TURN_PASS` must be unset. At least 32 characters (make one with `openssl rand -hex 32`); empty or only spaces counts as unset. Never printed |
| `RESERVATION_APPS` | What the reservation board offers. Unset or empty: the six the team has always had (`vw_1:VW Box 1,vw_2:VW Box 2,vw_3:VW Box 3,vw_4:VW Box 4,ogc_services:OGC Services,shredder:Shredder`). Otherwise `id:Name` pairs separated by commas, 1 to 12 of them: ids of 1 to 32 lower-case letters, digits or underscores, each used once; names of 1 to 40 printable characters. `off` (any case) turns the board off: no board, no button, no file. Read when the server starts, so a change needs a restart. Bookings of an id taken out of the list stay in the file, are no longer shown and run out as usual |
| `TURN_TTL_S` | How long a login made with `TURN_SECRET` lasts, in whole seconds: 600 to 172800, default 86400 (24 hours). Ignored without `TURN_SECRET` |

A setting with a bad value stops the server at start with one line naming the setting (a secret or an address is never repeated in it). Every setting is optional; with none set, the server runs as it always has.

Rooms and desk pods are set up in build mode (see above); the office that ships with the app is `shared/default-layout.ts`. A room's size limit and
"knock to enter" setting are in the Rooms tab too.

## Deploying

The repository has a `Dockerfile` for running the office as one container. It is optional: `npm install && npm run dev` and
`npm run build && npm start` work as before.

```sh
docker build --build-arg GIT_SHA=$(git rev-parse --short HEAD) -t shyft-office .
docker run -d --name office -e DATA_DIR=/data -v office-data:/data -p 127.0.0.1:3390:3001 shyft-office
```

Then open `http://localhost:3390`. For a server of another architecture, build with `--platform linux/amd64`
(the Dockerfile picks nothing itself, so a build uses the architecture of the machine it runs on).

- **Quake in the image.** `--build-arg WITH_QUAKE=1` runs `npm run quake:setup` while building and puts the files in `/quake` (the image sets `QUAKE_DIR=/quake`). The default is `0`: the image downloads nothing and the game is not offered.
- **Check it.** `npm run docker:smoke` builds the image, starts it, connects two players, claims a desk, stops and starts the
  container and checks the desk is still claimed, then removes everything it made. It publishes nothing but
  `127.0.0.1:3390` (`SMOKE_PORT` changes the port), or, with `SMOKE_NET=<a docker network>`, joins that network and publishes no
  port. `SMOKE_PLATFORM=linux/amd64` only builds for that platform.
- **Check an image you built.** `SMOKE_IMAGE=<name:tag> npm run docker:smoke` runs the same checks on an image already on this
  machine (build it with `--build-arg GIT_SHA=$(git rev-parse --short HEAD)`: the check expects that commit in `/health`)
  instead of building one. It reports the image's architecture and size, and never removes it. It cannot be combined with
  `SMOKE_PLATFORM`.
- **The image on every merge.** The workflow `.github/workflows/image.yml` runs on every push to `main` (and by hand from the
  Actions tab): it installs from the lockfile, runs the typecheck and the tests, builds the image for `linux/amd64`, runs
  `npm run docker:smoke` on that very image, and then pushes it to a private Amazon ECR repository tagged with the full commit
  SHA. The push needs two repository secrets, `IMAGE_REPOSITORY` (the repository address, no tag) and `IMAGE_PUSH_ROLE` (the
  role to assume; the push job logs in with GitHub's OIDC token, so no keys are stored). Without them the push is skipped with a
  note in the run summary and everything else still runs. The run logs are public, so the push job masks what it reads from the
  two settings, and the summary shows the tag and digest only. A commit that already has its tag in the registry is not pushed
  again.
- **Health.** `GET /health` answers `{"ok":true,"version":…,"commit":…,"uptime_s":…}` without reading the disk. `GET /ready` answers
  200, or 503 once the server has been told to stop. Point a cluster's readiness probe at `/ready`.
- **One copy only.** Every live thing (who is where, calls being set up, a Pointing Room, the arena) lives in the one process,
  so run exactly one instance, and replace it (stop, then start) rather than rolling a second one in beside it.
- **Stopping.** On `SIGTERM` the server saves, tells every page to reconnect (WebSocket close code 1012) and exits 0. Pages
  reconnect by themselves, so a restart costs everyone a few seconds, and a call in progress is cut off for that moment. Give
  the container a stop grace of at least 15 seconds.
- **The data volume.** Mount a volume on `/data` (the image sets `DATA_DIR=/data`); everything saved is there. The image runs
  as user `node` (uid 1000), so the volume must be writable by it (`fsGroup: 1000` on Kubernetes). See Backups and going
  back below.
- **The first office.** Set `START_OFFICE=big` before the first start on an empty volume to open with the big ready-made
  office. A volume that already has an office keeps it, whatever the setting says.
- **Read-only.** Nothing is written outside `/data`, so the container runs with `--read-only`.
- **Logs.** The image logs ids only (`LOG_NAMES=0`); set `LOG_NAMES=1` to see display names. Chat text is never logged. The
  start line lists the settings in use, never a secret.
- **Behind a proxy.** Set `PUBLIC_URL` to the address people open, and `TRUST_PROXY` only when a proxy you control sits in
  front (see Settings). A proxy must pass WebSocket upgrades on `/ws`.
- **Safety headers.** Every answer tells the browser not to guess file types, to tell other sites only the office's own address, never the page or anything after it, to let only the office use
  the camera, microphone and screen, and to show the office in a frame only on its own pages and those in `FRAME_ANCESTORS`.
  HSTS (browsers then use https only) is sent only when `PUBLIC_URL` starts with `https://`.
- **Connection limits.** `MAX_SOCKETS` (500) and `MAX_SOCKETS_PER_ADDRESS` (100) cap open connections; a refusal is logged at
  most once a minute per reason, naming the setting to raise.
- **Calls.** Calls go directly between browsers over public STUN. People on networks that block direct connections
  (strict company or hotel firewalls) need a TURN relay, a server that passes their audio and video along; without one
  their calls may not connect. The office does not run the relay: run one such as coturn next to it. The safer way is a
  shared secret: set `TURN_URL` to the relay's addresses and `TURN_SECRET` to a long random value (`openssl rand -hex 32`),
  and give coturn the matching lines. The last ones keep the relay out of the network it sits in: every member gets a
  login, and a relay must never reach into that network for them.

  ```
  use-auth-secret
  static-auth-secret=<the same value as TURN_SECRET>
  realm=<your address>
  no-multicast-peers
  denied-peer-ip=10.0.0.0-10.255.255.255
  denied-peer-ip=172.16.0.0-172.31.255.255
  denied-peer-ip=192.168.0.0-192.168.255.255
  denied-peer-ip=127.0.0.0-127.255.255.255
  denied-peer-ip=169.254.0.0-169.254.255.255
  ```

  Every page that connects then gets its own login (a name made of its expiry and a random tag, never a person's name or
  id) that stops working `TURN_TTL_S` after it was made (24 hours by default). Every half of that time the office sends
  each open page a new one, so a page left open can still start calls through the relay without a reload. A running call
  is not restarted for this; if it has to reconnect later, it uses the new login. coturn's code checks the expiry when a
  relay session starts, so a running call should outlive the login it began with (read in the code of 4.6.1, not tried
  on a running relay). Another relay may check again during a call: a call running through it then drops when the login
  it is using runs out, and should reconnect by itself with the new one (some seconds, up to about half a minute).
  Whenever a page reconnects (the office restarted, the computer slept, the network changed) it also gets a new login.
  Open ports 3478 (UDP and TCP) and 5349 (TLS, for `turns:`, which also needs coturn's `cert=` and `pkey=` pointing at
  the relay's TLS certificate) on the relay, plus its relay port range (coturn's
  `min-port` to `max-port`, 49152 to 65535 unless set). The older way, one fixed login for everyone (`TURN_USER`,
  `TURN_PASS`), still works; the start line says which one is in use.
- **Reservations.** The board's bookings are in `<data folder>/reservations.json`, written beside itself and renamed on
  every booking and cancel, so a booking that was confirmed survives a crash or a hard stop. A booking is deleted once it
  has ended (at start and every minute); current and future ones are kept. A file the office cannot read is moved aside as
  `reservations.unreadable-<time>.json` (left for you to read; backups skip it) and the board starts empty; a single bad
  entry is skipped with one warning, and is gone from the file at the next save. A file written by a newer version is left
  untouched and the board is read-only until that version runs again; so is a file that cannot be opened at all (its
  permissions, a disk error), until the office restarts. To clear the board, stop the office and delete the file. There is no admin cancel: to remove
  one booking, stop the office, delete its entry from the file and start it again. Only one office may use a data folder
  at a time. With sign-in off, a booking is owned by a member id the browser keeps, as strong as a desk claim (anyone who
  copies someone's member id can act as them); with sign-in on it is the account's.
- **The reservation page.** The same server serves the board on a page of its own at `<office address>/reservations`
  (also `/reservations/` and `/reservations.html`; behind a portal `/apps/<slug>/reservations`). It is a second page in the
  same build, `reservations.html` next to `index.html`, and the Dockerfile copies it into the image with the office's page; a
  build without it answers 404 there rather than showing the office. Nothing is new for a company portal: it is the same
  app, with no tile of its own and no extra step for the portal's admin. The page signs in exactly as the office does, so a
  signed-in person can watch the board from it without showing in People, the head counts or anyone's call. Each open page
  is one connection, and counts toward `MAX_SOCKETS` and `MAX_SOCKETS_PER_ADDRESS` like an office tab.
- **Sign-in.** Take `OIDC_CLIENT_SECRET` and `SESSION_SECRET` from your secret store, set an `https://` `PUBLIC_URL`, and
  start on a fresh data volume (see Signing in). Behind a company portal there is no secret to store: set the portal's
  three addresses and names and start on a fresh data volume (see Behind a company portal).

### Backups and going back

Everything the office saves is in its data folder (`DATA_DIR`; `data/` in the repository, `/data` in the image): desk
claims, rooms and settings (`office-state.json`), the published office and its drafts (`layout.json`), custom objects
(`objects/`), studio items and drafts (`items/`, `studio/`), Pointing Room sessions (`pointing/`) and the reservation board
(`reservations.json`). Saved characters are inside `office-state.json`. A copy of `reservations.json` put back later loses
the bookings that have ended by then at the next start.

**Make a copy.** It is safe while the office runs: every file is written beside itself and renamed into place, so each
file copied is whole.

```sh
npm run backup -- --to /path/to/backups
npm run backup -- --to /path/to/backups --keep 7
```

This makes `/path/to/backups/office-<YYYYMMDDTHHMMSSZ>/` with the data folder's files and a `MANIFEST.json` (the time,
the version, the commit, and each file's size and sha256). The manifest is written last: a folder without one is an
unfinished copy. `--keep 7` then removes the oldest finished copies beyond the newest 7 and nothing else. `--from <folder>`
copies another data folder than `DATA_DIR`. The copy leaves out a save that is half-way (`*.tmp`), a top-level
`lost+found`, and files the office set aside as unreadable, so those are not in a copy. `<data folder>/backups` is always
left out of the copy; it is also the only `--to` inside the data folder that is allowed (folders are compared as they
really are, symlinks followed). Each step prints one line; the command ends 0, or 1 with one line saying what went wrong.

**Check a copy.** This proves a copy can be started from:

```sh
npm run backup -- --check /path/to/backups/office-20261215T015500Z
```

It checks every file against the manifest, starts the office from a throwaway copy in the temp folder on a free port, asks
`/health`, looks for a file the office could not read or set aside while starting, then stops it and removes the
throwaway copy, also when it is stopped with Ctrl+C. The copy itself is only read. It prints `PASS` or `FAIL` lines
naming the file, and ends 0 or 1. It needs a writable temp folder (`TMPDIR`): in a read-only container give it one
(`--tmpfs /tmp` on `docker run`) or check a copy of the copy outside the container. A copy made at the very moment a
custom object was removed can fail the check on that object; make a new copy.

**Go back to a copy.**

1. Stop the office (`docker stop office`, or Ctrl+C on `npm start`).
2. Move the data folder aside, for example `mv data data.before-restore`; keep it until the office runs well again.
3. Copy the chosen copy's contents in, without its manifest:

   ```sh
   mkdir data
   cp -a /path/to/backups/office-20261215T015500Z/. data/
   rm data/MANIFEST.json
   ```

4. Start the office and read its start line. A copy written by a newer version is refused with one line saying so: an
   older image refuses data written by a newer one, so keep the previous image too when you upgrade.

**In a container.** `docker exec office npm run backup -- --to /data/backups --keep 7` keeps copies on the data volume
itself. That protects against a bad change (a broken office published, desks lost), not against losing the disk: also
snapshot or copy the volume somewhere else, as for any other disk. Copies on the data volume use up to (keep + 1) times
the data, since a new copy is made before the oldest is removed: size the volume for it, or point `--to` at another disk.

To go back to a copy kept on the named volume (`-v office-data:/data`), stop the office and run a one-off container on
the same volume. It moves everything except `backups` into a dated `before-restore-<time>` folder, copies the chosen copy
in and removes its manifest; the copies in `/data/backups` stay where they are:

```sh
docker stop office
docker run --rm -v office-data:/data -e COPY=office-20261215T015500Z --entrypoint sh shyft-office -c '
  set -e; cd /data
  test -f "backups/$COPY/MANIFEST.json" || { echo "no finished copy backups/$COPY"; exit 1; }
  aside=before-restore-$(date -u +%Y%m%dT%H%M%SZ); mkdir "$aside"
  for f in *; do case "$f" in backups|before-restore-*|lost+found) ;; *) mv "$f" "$aside/" ;; esac; done
  cp -a "backups/$COPY/." .
  rm MANIFEST.json'
docker start office
```

Read the start line, and once the office runs well remove the `before-restore-<time>` folder (otherwise the next copies
carry it too).

## How it's put together

- `shared/layout.ts`, `shared/catalog.ts`, `shared/world.ts`: the office as data (a layout of floors, walls, placed
  furniture, rooms and pods), the furniture it can hold, and the compiler that turns a layout into the tile grid, areas and
  desks. `shared/map.ts` exposes the current compiled office; both views, the server and collision all read it.
  `layout-check.ts` and `layout-merge.ts` find what is wrong with a layout and merge two edits; `objects.ts` is the custom object format. `items.ts` is the item (parts) format, `readymade.ts` the ready-made list, `items-edit.ts` what happens to placed copies when an item changes.
- `shared/finishes.ts`, `shared/themes.ts`, `shared/room-kits.ts`, `shared/desk-look.ts`, `shared/season.ts`: the look of the office as pure data and rules (finish list and paint keys, themes and light, room kits, desk looks, seasons). `src/finish.ts` paints a finish into pixels with no canvas; `src/surfaces.ts` picks what each tile draws in both views; `src/seasonal.ts`, `src/light.ts`, `src/desk-look/` and `src/builder/{themes,kits}.ts` are seasonal touches, light tint, the Customize desk panel and the two builder tabs.
- `shared/arena.ts`: every rule of Office Arena (teams, phases, damage, money, shots, spawns) as pure functions; `server/arena.ts`
  runs the one match and `src/arena/` draws its HUD, shop, scoreboard and panel.
- `shared/proximity.ts`: who is linked to whom (distance, walls, private areas, desks, status). Pure functions. An
  open-floor call starts once two people have kept about the same place next to each other for about half a second
  (standing or walking together), so walking past someone opens nothing; leaving a call, rooms and desks are instant.
- `shared/reservations.ts`: the reservation board's rules on whole UTC hours (conflicts, the booking window, owner-only
  cancel, ended bookings, the checks on every request, the `RESERVATION_APPS` reader), used by the server and the browser.
  `server/reservations.ts` keeps the bookings and `data/reservations.json` and is the one judge of every book and cancel.
  The reservation page opens the same `/ws` but says `board` instead of `join`. The server keeps such a connection in a list
  of its own, never with the people in the office, so nothing meant for the office (positions, chat, calls, desks, pets,
  shares) can reach it: it gets `boardWelcome` (the clock, the member id it books as, the board) and the board's own
  bookings and cancels, and may send only `reserve`, which goes to the same judge as the office's. Who books is decided
  as for `join`: the signed-in account when sign-in is on (`server/board.ts`), whatever the page says. The server answers
  `/reservations` with the built `reservations.html`, its addresses filled in as the office page's are (`server/page.ts`).
- `shared/protocol.ts`: WebSocket message types. `shared/sprites.ts`, `shared/status.ts`: the sprite-sheet format and
  status rules, shared by the server, the browser and the command-line tools.
- `server/app.ts`: the server. It decides who can see, hear and message whom; browsers only play the calls.
  `links.ts` (link engine), `office.ts` (rooms, desks, knocks), `store.ts` (saved state), `sprites.ts` (sheets),
  `api.ts` (the builder's HTTP API), `layout-store.ts` (published layouts and drafts), `objects.ts` (custom objects),
  `items.ts` (studio items and their versions), `helper.ts` (the optional AI helper).
- `src/media.ts`: calls, one direct WebRTC connection per linked person, with per-person volume; a call that does not connect is rebuilt by itself, a few times (rules in `src/call-retry.ts`).
- `src/art.ts`, `src/palette.ts`: built-in pixel art, 32 pixels per tile and per character, is generated in code with one shared
  palette; custom characters come from sheets. `src/scale.ts` keeps zoom to whole device pixels so the art stays crisp.
- `shared/cart.ts`, `src/cart-drive.ts`, `src/cart.ts`: go-carts. How one drives (pure, in small steps that each ask the walls and doors),
  when Shift summons yours, and how they look. The server only passes on who sits in one; its move checks are the same as on foot.
- `src/render2d.ts`, `src/render3d.ts`: the two views. They share one avatar interface. First person draws furniture as solid
  boxes (`src/mesh3d.ts`) into a per-pixel depth buffer, so furniture and people hide each other correctly.
- `src/builder/`: build mode (draft, tools, undo, panel). `src/studio/`: the furniture studio (model, previews, panel, helper).
  `src/item2d.ts`, `src/pattern.ts`, `src/materials.ts`, `src/raster.ts`: how items are drawn in both views, from the same parts.
- `src/main.ts`: input, game loop, networking glue. `office-ui.ts`, `status.ts`, `callPanel.ts`, `join.ts`: UI.
- `tools/`: sprite and object templates and checkers, the example generator, the load-check bots, and `e2e/cdp.mjs`.

## Checks

```sh
npm run typecheck
npm test                                       # unit and integration tests
npm run bots -- --count 25 --groups 5x5        # 25 headless players: checks links and server speed
OFFICE_BOTS_TOKEN=<token> npm run bots -- --url ws://127.0.0.1:3400/apps/office/ws --count 25 --groups 5x5   # the same through a portal (see Behind a company portal); OFFICE_BOTS_COOKIE works too
npm run fake-portal -- --port 3400 --target http://127.0.0.1:3321   # a pretend company portal for trying SIGN_IN=portal
npm run bots -- --count 25 --groups 5x5 --door meet-b   # also a Pointing Room in Meeting Room B: 500 imported tickets, bots walking in and out (its own server only)
node tools/e2e/ui-sweep.mjs --url http://localhost:3320 --admin <token> --quick --out sweep   # UI sweep (see below)
```

Add `?calldebug` to the address to see each call's connect times (link, path found, connection up, first sound, first picture, direct or relayed) in a corner panel with a Copy button; nothing is sent anywhere.

The UI sweep (`tools/e2e/ui-sweep.mjs`, options in its header) drives two real browsers through every place and open panel at several
window sizes and writes `FINDINGS.md` and pictures to `--out`; it exits 1 on a new BLOCKER or MAJOR, or when a place or state could not be checked. Run it only against a copy of
the app with throwaway data (a try port): it claims a desk and starts a match, and it refuses ports 5173 and 3001.

Calls between direct browser connections work well for small groups: an open-floor conversation is capped at 8
people, and in a meeting room of more than 8 only the six most recent speakers send video. For bigger groups the
call code is behind one interface (`MediaTransport` in `src/media.ts`), so a media server can replace it.

The design documents are in `specs/001-gather-office-spaces/`, including `research-gather.md` (what Gather does,
as observed in its shipped web client) and `quickstart.md` (how to try each feature by hand).

## Ideas for next steps

- Sign-in, so desks and admin rights belong to people rather than browsers.
- A media server for large meetings; recording.
- A map editor / Tiled import, multiple floors.
- Animated and moving objects, and full 3D.
