# Give each film or program its own look

[Stream roadmap](../ROADMAP.md) · Proposed for a future release · December 13, 2026

Pick a poster you like and use it as is. If your film already has a look, start with the closest design and make it yours. You could match the lettering on your festival poster, for instance, or use the same red for Play that you used in the opening titles.

## Start with a 27 × 40 film poster

Give all seven templates the portrait proportions of a 27 × 40 one-sheet. Start with black, white and gray for the background, type, rules and buttons. Let typography, spacing and the placement of the still distinguish each design. Keep the filmmaker's artwork in its original colors. Any extra color is their choice.

Use the same proportions in the live preview and the Full embed. At 540 px wide, the poster is 800 px tall. Keep the still in its saved framing and the video in its own aspect ratio. Let long credits, the full program lineup and other details continue below the poster. At large text sizes, let the poster grow so titles and controls stay readable. Playback and checkout use the space they need.

## Five more poster designs

Keep Festival Broadside and Midnight Marquee alongside these five new options for both films and programs. Show each design with the filmmaker's own title and artwork in the live preview. Preserve the appearance of existing embeds.

| Design | When to use it | How it works |
| --- | --- | --- |
| Still Frame | A single shot tells the story. | Run the still across the full width. Set the title in a black band just below it, with room for the byline and credits. |
| Title Card | You're still working on the artwork. | Set an oversized black title on white, with the byline or program runtime in one corner. Play starts the preview in the same space. |
| Split Screen | You want the still and synopsis visible together. | Set the title across the top. Place a framed still and a short synopsis side by side below it, separated by a thin gray rule. Stack them on narrow screens. |
| Key Art | Your artwork already includes the film's lettering. | Leave the framed thumbnail clear. Put Play, the title and runtime in a compact strip below the image. |
| Liner Notes | The cast, collaborators or lineup are a big part of the draw. | Pair a framed still with compact, typeset rows. Lead with the selected credits for a film or the running order for a program. Skip empty rows. |

## What filmmakers can change

Keep **Poster template** above the live preview in **Details**. Put four controls together beside it on desktop and stack them with the preview on phones. Every design works as soon as you pick it.

- **Accent color** offers swatches and a six-digit hex value so filmmakers can match existing artwork. Carry the accent into rules, Play and the selected program entry.
- **Background** offers the template default, light or dark. Stream picks readable text and button colors. If an accent would disappear, keep it for decoration and use a contrasting control.
- **Title font** offers the template default, sans serif, serif or condensed. Use the existing local font stacks.
- **Title alignment** offers the template default, left or center. Keep long titles readable at every width.

Reuse the thumbnail framing controls and the existing checkboxes for which details to show. Keep three choices distinct.

- **Save in Details** makes the customized look this film or program's default. The original template stays available. Other titles keep their own settings.
- **Reset style** restores the selected template's neutral defaults in the preview. It leaves the image, credits, lineup and offers alone. Reverting every edit disables Save again.
- **Use saved style** in the embed builder restores the title's published look, including the filmmaker's tweaks. Changes in the builder apply only to the link or code you copy.

Show this next to the copy buttons.

> Want this look on a page you've already published? Replace the player link or embed code on that page.

## Build and verify

1. **Try the two extremes first.** Mock up Still Frame and Title Card with *A Trip Down Market Street* and a four-film program at 320, 390, 540 and 640 px. Check the 27 × 40 proportions with standard text. Try a long title, light and dark stills and missing artwork. If a new design needs an image and none is available, show Title Card until the filmmaker adds one.
2. **Share one renderer.** Extend [the template registry and poster markup](../src/film-embed.js) and [poster styles](../public/poster.css). Reuse them in the [Details preview](../public/poster-display.js), embed builder and [public player](../src/player-page.js). Apply `aspect-ratio: 27 / 40` to the poster and include its height in the Full embed estimate before adding details and lineup rows. Respect the saved [thumbnail framing](../src/thumbnail-frame.js). Keep one text heading and one video. Leave captions, watermarks, prices, checkout and errors under Stream's control.
3. **Save the look once.** Store only the values that differ from the chosen template alongside the film or program's template ID. Include them in [program change detection](../src/program-editor.js) and the [published snapshot](../src/program-catalog.js). A program draft stays private until published. Test that saving a custom accent, resetting the template and restoring the published style each give the expected color. Existing records need no migration.
4. **Keep sites independent.** Preserve both existing template IDs and `show`. Bare player links follow the published defaults. Links with an explicit `poster` keep that design and its template defaults unless they carry overrides. Copy only approved style values into new links. Validate them in the builder, player and [oEmbed](../src/oembed.js). Reject duplicate or unknown oEmbed options. Allow no custom CSS, markup or remote fonts. Film details and offers still come from the published title.
5. **Finish the other three designs and test all seven.** Extend the [dashboard](../test/dashboard.test.js), [player](../test/viewer-server.test.js) and [browser checks](../scripts/check-setup-browser.js). Compare preview, copied link, pasted iframe and oEmbed at each width. Put two different looks for one title on the same page. Verify keyboard focus, contrast, text at 200% zoom, the last lineup entry and checkout. Confirm older embeds retain their styling. When [Mini](embed-options.md#2-build-mini) ships, check that switching back to Full restores every poster setting.
