# Quickstart: The office screen

Run `npm install && npm run dev` and open the address twice, as A and B (camera and microphone work on localhost). Do each scenario in the map view and in first person.

1. **One bar (US1)**: switch the view: the bar stays put. Tab through the buttons: each shows its name and key. With focus on the microphone, press Enter: it turns on and the chat stays closed.
2. **Nothing moves (US2)**: A is in first person. B walks up, then A shares a screen, then opens Status: the view switch and the small map stay where they are. Open Keys: it takes Status's place. Esc closes it.
3. **Where you are (US3)**: A walks into a meeting room: the chip shows its name, a lock and "Private". Click the chip: the list opens. Wave at B: B gets a notice. Press Go to: A walks to B; Esc stops the walk and the list stays open.
4. **The look (US4)**: reload with the browser's network log open: every request goes to the office's own address.
5. **Chat and keys (US5)**: with A's chat closed, B sends three lines: A sees the last two and a count of 3. Enter opens the chat and Esc closes it. Reload: the Keys card stays closed.
6. **Match and board (US6)**: A starts a match and B joins: both bars shrink to microphone, camera, Leave match and Keys (A also keeps Arena). Leave: the full bar is back. In the Pointing room press P: the bar and the view switch stay in reach.
7. **Small windows**: at 1024x768 and 1280x600, open a call, a share, the chat and Status together: nothing overlaps, and Status scrolls when it is too tall.
