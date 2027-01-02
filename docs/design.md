# Design system

Colours, type and rules for everything that carries the Shinkai name: pages, docs, slides. The logo files are in [logo](logo/README.md). The same rules as working code: [theme.css](../web/shared/theme.css), and the page `/design` of the showcase.

**The idea.** A person signing in came for the app, not for this page. So the pages look like the ones everybody already knows, and the care goes into the details. Gold means one thing: *the one action that leads on*. Everything else stays quiet.

- [Colours](#colours)
- [What goes with what](#what-goes-with-what)
- [Type](#type)
- [Space, corners, depth, movement](#space-corners-depth-movement)
- [Rules for pages](#rules-for-pages)
- [Copy this](#copy-this)

## Colours

Light and dark follow the system of the reader. The greys lean towards the gold.

| Name | Light | Dark | For |
|---|---|---|---|
| ground | `#F4F2ED` | `#141210` | the page |
| surface | `#FFFFFF` | `#221F19` | panels, dialogs, buttons |
| sunken | `#F1EEE7` | `#2A2620` | quiet areas inside a panel |
| ink | `#1D1810` | `#FBF4E4` | text, the blades of the logo |
| ink-2 | `#5C5546` | `#B8B09F` | hints, second lines |
| field-line | `#8A8272` | `#857D6C` | borders of inputs |
| gold | `#A86A00` | `#FFB92E` | the core of the logo, the main button, the focus ring |
| gold-text | `#8A5600` | `#FFB92E` | links |
| red | `#B3261E` | `#FF9B8C` | errors, blocked, dangerous actions |
| green | `#17603C` | `#86D6A6` | done, in order |

## What goes with what

Contrast, calculated with the WCAG 2 formula. Text needs 4.5, large text and shapes need 3.

| Text or shape | on ground, light / dark | on surface, light / dark | Use |
|---|---|---|---|
| ink | 15.8 / 17.1 | 17.6 / 15.0 | all text |
| ink-2 | 6.6 / 8.7 | 7.4 / 7.6 | small text too |
| gold-text | 5.5 / 10.9 | 6.2 / 9.6 | small text too |
| red | 5.8 / 9.2 | 6.5 / 8.1 | small text too |
| green | 6.8 / 10.8 | 7.6 / 9.5 | small text too |
| **gold** | **4.0** / 10.9 | **4.4** / 9.6 | **on light only shapes and large text** |
| field-line | 3.4 / 4.6 | 3.8 / 4.0 | borders only |

- **One gold button on a page.** On light it has white text, on dark the dark ink. White on flat `#A86A00` is 4.4, a little too weak, so the button gets darker towards its foot, where the label stands.
- **Red only for danger.** A dangerous button looks dangerous and asks first.
- Colour never speaks alone. An error also has words, a state also has its name.

## Type

| Role | Typeface | Size / line | Weight |
|---|---|---|---|
| title | Atkinson Hyperlegible Next | 28 / 34 px | 650 |
| heading | Atkinson Hyperlegible Next | 19 / 26 | 650 |
| text, button | Atkinson Hyperlegible Next | 15 / 22, button 15 / 20 | 400, 600 |
| label | Atkinson Hyperlegible Next | 14 / 20 | 550 |
| hint | Atkinson Hyperlegible Next | 13 / 18 | 400 |
| codes, keys, paths | Atkinson Hyperlegible Mono | as the text beside it | 400 |

Both are free under the SIL Open Font License. Host the files yourself: a login page loads nothing from others.

- Sentence case everywhere: "Send again", not "SEND AGAIN" or "Send Again".
- The code face is only for what a person compares or types character by character.
- Numbers that change stand in columns: `font-variant-numeric: tabular-nums`.

## Space, corners, depth, movement

- **Space** in steps of 4. Little inside a group, much between groups.
- **Corners:** 10 px on inputs and buttons, 18 px and more on panels, round on badges and avatars.
- **Depth:** a panel lies on the page with a thin border and a soft shadow in three layers. The gold button has a soft shadow in its own colour. Nothing else floats.
- **The dark side:** the side of the console, the side of the sign-in page and the head of the showcase are dark (`#17130C`) in light and in dark mode, with the logo large and faint in a corner. Inside them the dark colours of the table above apply.
- **Touch targets** at least 44 px high.
- **Movement** only answers an action, and is off for people who ask for less.

## Rules for pages

- **The name of the app leads** in the form. Shinkai is named small at its foot, and with room (1024 px and wider) on a dark side beside the form that says what protects the sign-in.
- **Say who and where:** the email with "Not you?", and which step this is. Show a total only if it is known.
- **Nothing jumps.** The title and the first field stay in the same place in every step.
- **Errors stand at their field**, and waiting is visible on the button that was pressed.
- **On a phone** the authenticator app opens from the page. Nobody can scan their own screen.
- **Never show** a control that does nothing, or a state that isn't true.

## Copy this

```css
:root {
  color-scheme: light dark;
  --ground:     light-dark(#F4F2ED, #141210);
  --surface:    light-dark(#FFFFFF, #221F19);
  --sunken:     light-dark(#F1EEE7, #2A2620);
  --ink:        light-dark(#1D1810, #FBF4E4);
  --ink-2:      light-dark(#5C5546, #B8B09F);
  --field-line: light-dark(#8A8272, #857D6C);
  --gold:       light-dark(#A86A00, #FFB92E);
  --gold-text:  light-dark(#8A5600, #FFB92E);
  --on-gold:    light-dark(#FFFFFF, #1D1810);
  --red:        light-dark(#B3261E, #FF9B8C);
  --green:      light-dark(#17603C, #86D6A6);

  --sans: "Atkinson Hyperlegible Next", system-ui, sans-serif;
  --mono: "Atkinson Hyperlegible Mono", ui-monospace, monospace;
}
```

To force one theme, set `color-scheme: light` or `dark` on the root element. `light-dark()` takes colours only: for a shadow, put it around the colour, not around the whole shadow.
