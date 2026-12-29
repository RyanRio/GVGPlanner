# The site on phones

Pages change at 720 px and narrower (`src/usePhone.ts`); what only phones see is styled in `src/phone.css`. `src/touch.css` has what every touch screen gets, tablets and the Discord Activity included. Anything seen on a computer belongs in `src/styles.css`.

## What is different
- **Bar at the bottom** (`src/PhoneNav.tsx`): Plan, Teams, Damage, Tickets and More, which holds the other pages and Sign out. It takes the place of the rows of tabs.
- **Your attacks** (`src/MyAttacks.tsx`): first on the Battle Plan, the signed-in member's own attacks still to do, those they can play now first. It needs a Discord account linked to a roster member.
- **Board**: one circuit at a time, starting with the one the gym is on, or every circuit of one leader with the leader filter.
- **A battle** opens in place of the page it was picked on. "Back" and the phone's own Back button return to the same spot (`src/usePhoneBattle.ts`).
- **Save plan** and its messages stay above the bar while there is something to save. The Excel export isn't offered.
- **Rotation editor**: laid out like the game's battle (`src/BattleScreen.tsx`).
- **Add to Home Screen**: icon, name and shortcuts are in `public/app/manifest.webmanifest`. It needs a connection; nothing is kept for offline use.

## When adding to the site
- **Tables**: give the table `phone-cards` and each cell a `data-label` with its column's name, and every row becomes a card on phones. `wide` puts a cell on a line of its own, `lines` on the table does so for all. Without it a table scrolls sideways with its first column in place.
- **Fields** have 16 px text on touch screens, because an iPhone zooms in on smaller ones and stays zoomed.
- Things to tap are 32 px or higher. The browser's own drag and drop doesn't work on phones, so offer buttons too, or follow the pointer as `src/useStepDrag.ts` does.
- Long lists show a first part with "Show more".
- A page opened with a tap needs a way back that the phone's Back button also takes.

## Checking
`scripts/site-harness/README.md`: the whole site with a made-up gym, and `npm.cmd run site:check -- --width 375` to list what is too wide, too small to tap or would make an iPhone zoom. Add `--strict` to fail on it.
