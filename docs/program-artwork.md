# Three shorts. One ticket.

The [editable SVG](../public/program.svg) keeps the fan of three posters from Stream’s original homepage. The pictures are original geometric designs. The ticket uses the play mark from [Stream’s favicon](../public/favicon.svg). There are no film stills, embedded bitmaps or font dependencies.

## Editing the artwork

The viewBox is 960 × 560 with a transparent background. Each poster is a separate group. Edit `reflection`, `aperture` or `waves` to change a print. Move `short-one`, `short-two` or `short-three` to adjust the fan. The `admission` group layers the ticket over the three prints. Both ticket ends reuse the same `stub`.

Keep the heading, prices and rental terms in [the homepage](../src/filmmaker-home.js). The adjacent heading describes the graphic, so the decorative SVG is hidden from screen readers. The homepage references the four SVG groups directly. Each print clips inside its own 300 × 450 viewport. The [homepage styles](../public/filmmaker-home.css) give the posters and ticket an eight-second loop. The hero pause button controls both animations, and reduced motion keeps them still. Use lime, pink, neon blue and yellow sparingly on the prints and player mark. Check the light and dark backgrounds and make sure the mark and ticket stubs stay distinct at phone width.

## Link previews

The separate [sharing image](../public/stream-social.png) uses the homepage headline, wordmark and a still frame of the play mark on the dark background. Export at 1200 × 630 in PNG format. If the headline or artwork changes, update its alternative text in [the page template](../src/workspace-page.js). Run the edge and browser checks before sharing a public URL.

## PNG export

From the project root, this produces a transparent 1920 × 1120 copy for use outside the site.

```sh
node --input-type=module -e "import sharp from 'sharp'; await sharp('public/program.svg', { density: 144 }).png().toFile('stream-program.png')"
```
