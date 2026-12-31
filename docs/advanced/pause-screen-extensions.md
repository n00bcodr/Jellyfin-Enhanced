# Pause Screen for Plugin Authors

Other plugins and scripts can add a section to the [Custom Pause Screen](../enhanced/enhanced-features.md#custom-pause-screen). JE supports two things for this: an empty slot, and an event each time the pause screen opens or closes.

## Example

```js
document.addEventListener('je:pause-screen-shown', async (event) => {
    const { itemId, container } = event.detail;

    let current = true;
    document.addEventListener('je:pause-screen-hidden', () => { current = false; }, { once: true });

    const text = await loadSomething(itemId);
    if (!current || !text) return;

    const section = document.createElement('section');
    section.textContent = text;
    container.append(section);
});
```

Listeners can be added at any time, before or after JE loads. Nothing happens when JE is not installed or the viewer has turned the pause screen off, so no check for JE is needed.

## Events

Both are dispatched on `document`.

| Event | When |
| --- | --- |
| `je:pause-screen-shown` | The pause screen opened, after the idle delay. JE has just emptied the slot; plugins that heard the event before yours may have added to it. |
| `je:pause-screen-hidden` | The pause screen closed: playback resumed, the viewer dismissed it, the title changed, the player closed, or the viewer opened Subtitle Sync or turned the pause screen off. |

| `event.detail` | Type | What it is |
| --- | --- | --- |
| `itemId` | String | Jellyfin item id of the title the pause screen describes. The same value in both events of one opening. |
| `container` | Element | The slot, `#pause-screen-extensions`. |

Every shown event is followed by one hidden event before the next shown event.

## The slot

- It sits on the right, where the disc art is, with the same width. While it holds anything, the disc is hidden.
- JE empties it each time the pause screen opens. Add your section in every shown event, and stop timers or requests in the hidden event.
- Add your own element and leave other children alone: several plugins can share the slot. They stack in the order they were added.
- To give the space back to the disc, remove your element. Hiding it is not enough.
- Content taller than 70% of the window scrolls, without changing the volume. Text inherits the pause screen's colour and size, a little smaller in short landscape windows.
- It is not shown where the disc is not shown either: windows up to 768 px wide, unless they are short and landscape. The events still fire.
- Clicks inside the slot do not resume playback. ++space++ and ++enter++ go to a focused button (also `role="button"`), link or form field in the slot. On the pause screen's own close button they close it and the video stays paused; anywhere else they resume playback. Text typed in an `<input>` or `<textarea>` never triggers player shortcuts, unless the field is inside a shadow root, where JE's own shortcuts still apply.
- On TV layouts the remote's arrows move between the overlay and its close button only, so controls in the slot cannot be reached with a remote.

The [CSS variables](css-customization.md#css-variables) `--pause-screen-disc-w`, `--pause-screen-disc-right` and `--pause-screen-text-size` size and place the slot.

!!! note "What stays stable"

    The two events, their `detail` fields and the slot's id are kept across releases. Other element ids, classes and variables of the pause screen are there for styling and can change.
