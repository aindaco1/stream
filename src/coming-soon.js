import { exampleTitle } from './example-checkout.js';

const still = '/market-street-still.webp';

// Five studies of the same 27 × 40 poster. These are illustrations, not selectable templates.
function photo(x, y, width, height) {
  return `<image href="${still}" x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice"/>`;
}

const linerNotes = `<rect width="189" height="280" fill="#222"/>
    <text x="12" y="27" font-family="Georgia,serif" font-size="14" textLength="165" lengthAdjust="spacingAndGlyphs" fill="#fff">${exampleTitle}</text>
    ${photo(12, 40, 165, 104)}
    <path d="M12 161H177M12 187H177M12 213H177M12 239H177M12 265H177" stroke="#888"/>
    <path d="M12 174h20m38 0h79M12 200h37m21 0h98M12 226h29m29 0h66M12 252h33m25 0h91" stroke="#eee" stroke-width="5"/>`;

const prints = [
  ['Still Frame', 'A full-width still above a bold white title on black.', `${photo(0, 0, 189, 167)}
    <path d="M0 167h189v113H0z" fill="#161616"/>
    <g fill="#fff"><text x="12" y="188" font-size="10" letter-spacing="3">A TRIP DOWN</text>
      <text x="10" y="225" font-weight="bold" font-size="37" letter-spacing="-2">MARKET</text>
      <text x="10" y="259" font-weight="bold" font-size="37" letter-spacing="-2">STREET</text></g>
    <circle cx="166" cy="248" r="10" fill="#fff"/>`],
  ['Title Card', 'Large black type on white, with no artwork needed.', `<path d="M12 15H177M12 264H177" stroke="currentColor" stroke-width="2"/>
    <g font-family="Georgia,serif" font-size="46" letter-spacing="-3">
      <text x="11" y="68" font-style="italic">A Trip</text><text x="11" y="113" font-style="italic">Down</text>
      <text x="11" y="163">Market</text><text x="11" y="208">Street</text>
    </g><text x="12" y="251" font-size="10" letter-spacing="2">1906</text>`],
  ['Split Screen', 'A still and synopsis side by side under the title.', `<text x="12" y="29" font-size="12" font-weight="bold">A TRIP DOWN</text>
    <g font-size="39" font-weight="bold" letter-spacing="-2"><text x="10" y="65">MARKET</text><text x="10" y="101">STREET</text></g>
    ${photo(12, 118, 94, 148)}
    <path d="M115 118V266" stroke="#888"/>
    <path d="M124 123h51m-51 8h45m-45 8h51m-51 8h51m-51 8h38m-38 8h47m-47 8h28" stroke="#555" stroke-width="3"/>
    <text x="124" y="264" font-size="14">1906</text>`],
  ['Key Art', 'The artwork fills the poster, with a narrow title strip below.', `${photo(0, 0, 189, 244)}
    <path d="M0 244h189v36H0z" fill="#111"/><path d="M11 255v14l11-7z" fill="#fff"/>
    <text x="32" y="267" font-weight="bold" font-size="12" textLength="145" lengthAdjust="spacingAndGlyphs" fill="#fff">${exampleTitle}</text>`],
  ['Liner Notes', 'A framed still above a list of credits or the program lineup.', linerNotes]
];

function poster(art, description) {
  return `<svg class="print-study" viewBox="0 0 189 280" ${description ? 'role="img" aria-label="' + description + '"' : 'aria-hidden="true"'} focusable="false">${art}</svg>`;
}

function layoutExamples() {
  const options = [
    ['full', 'Full poster', '540 × 800 px', 'Show the full poster, from the title down to the last credit.'],
    ['limit', 'Height limit', '540 × 480 px', 'Set a height for this site. People can scroll inside the player to see the rest of the credits.'],
    ['mini', 'Mini', '540 × 304 px', 'Start with the video and title. After the preview, people could rent or buy your film and check out in the same space.']
  ];
  return `<fieldset class="price-examples player-study">
    <legend>Compare layouts at the same width</legend>
    <div class="price-options">${options.map(([id,label,size,description]) => `
      <input type="radio" name="layout" id="layout-${id}" aria-describedby="example-${id}"${id === 'full' ? ' checked' : ''}>
      <label for="layout-${id}">${label}</label>
      <div class="study-layout">
        <div class="study-stage" aria-hidden="true"><div class="study-frame">${id === 'mini'
          ? `<img src="${still}" alt=""><span>${exampleTitle}</span><b>Rent &nbsp; · &nbsp; Buy</b>` : poster(linerNotes)}</div></div>
        <div id="example-${id}"><strong>${size}</strong><p>${description}</p></div>
      </div>`).join('')}
    </div>
  </fieldset>`;
}

function invitationExample() {
  const guests = [
    ['ines', 'iPad', 'May 8', 96],
    ['sam', 'Android phone', 'May 7', 42],
    ['jo', 'iPhone', 'May 6', 100]
  ];
  return `<figure class="faq-example invitation-study">
    <figcaption>Sample report · Market Street</figcaption>
    <dl>${guests.map(([name, device, date, percent]) => `<div>
      <dt>${name}@example.com</dt>
      <dd>${device} · Last watched ${date}</dd>
      <dd>${percent}% watched</dd>
    </div>`).join('')}</dl>
  </figure>`;
}

export function comingSoon() {
  return `<h1>Coming Soon</h1>
    <p class="faq-intro">Here’s what we’re planning for your films and programs. These are early designs, and we don’t have release dates yet.</p>
    <nav class="faq-index" id="topics" aria-label="Coming Soon topics">
      <a href="#posters">Posters</a><a href="#player">Player size</a>
      <a href="#devices">Viewing devices</a><a href="#downloads">Screening downloads</a><a href="#comments">Comments</a>
      <a href="#sharing">Social previews</a>
      <a href="#websites">Website builders</a><a href="#cloud">Cloud storage</a><a href="#studio">Studio storage</a>
    </nav>
    <section id="posters"><h2>Can I make the poster my own?</h2><div class="faq-answer">
      <p>We’re planning five more designs for films and programs. Each starts in black, white and gray, with the proportions of a 27 × 40 film poster.</p>
      <div class="poster-studies">${prints.map(([name,description,art]) =>
        `<figure>${poster(art, description)}<figcaption>${name}</figcaption></figure>`).join('')}</div>
      <p>You’ll be able to use any design as is or change the colors, title font and alignment. Save your look for that film or program, or just for one site.</p>
    </div></section>
    <section id="player"><h2>How much space will the player take up?</h2><div class="faq-answer">
      <p>Picture a full poster on your film’s website and a smaller player on a festival page. Both would sell the same film or program.</p>
      ${layoutExamples()}
    </div></section>
    <section id="devices"><h2>Did they watch it on a phone?</h2><div class="faq-answer">
      <p>Somebody tells you the subtitles are too small. It helps to know what they watched your film on.</p>
      <p>If you invite someone by email, you can already see <a href="/faq#screening-progress">how much they watched</a>. We’d add the kind of device they used the last time they watched.</p>
      ${invitationExample()}
      <p>We’d group laptops and desktops together. When the browser leaves us guessing, you’d see “Unknown.” We’d tell guests what we share before they press Play.</p>
    </div></section>
    <section id="downloads"><h2>Can I let someone download a screener?</h2><div class="faq-answer">
      <p>A festival programmer asks for a copy to watch on the flight home. You could turn on downloads just for the link you already sent them.</p>
      <figure class="faq-example download-study">
        <figcaption>Sample link · Festival jury</figcaption>
        <label>Allow downloads<input type="checkbox" role="switch" aria-describedby="download-example"></label>
        <p id="download-example" aria-live="polite">
          <span>Guests can stream the film while the link is active.</span>
          <span>Guests can keep a screening copy after the link expires. If you add a watermark, it stays on the copy.</span>
        </p>
      </figure>
      <p>Next to each invited email, you’d see how many times we sent the full file and the date of the last download. For a program, we’d break it down by film. Links without a guest list would still show totals only.</p>
      <p>Once somebody has the file, we can’t tell you if they watched it.</p>
    </div></section>
    <section id="comments"><h2>Can I get notes on a rough cut?</h2><div class="faq-answer">
      <p>“I’d cut here” makes a lot more sense when you know where “here” is.</p>
      <p>With comments turned on, your guests could pause the film and leave you a private note. Click the time next to it to go straight to that spot in the cut you sent them. They could also leave a note about the whole film.</p>
    </div></section>
    <section id="sharing"><h2>What will people see when I share a link?</h2><div class="faq-answer">
      <p>Choose <strong>Copy player link</strong> and paste it into a post or message. Here’s how your film could look.</p>
      <figure class="social-study">
        <img src="${still}" alt="A streetcar on Market Street in San Francisco">
        <figcaption><small>watch.streamyourfilm.com</small><strong>${exampleTitle}</strong>
          Take a ride through San Francisco in 1906.</figcaption>
      </figure>
      <p>A tap would take people straight to your player and offers. Each app decides how the preview looks. Only published films and programs would get a card.</p>
    </div></section>
    <section id="websites"><h2>Will Stream work with my website?</h2><div class="faq-answer">
      <p>We’ll test how the player fits your page and whether people can finish a rental on a phone.</p>
      <ul class="faq-flow" role="list" aria-label="Website builder plans">
        <li><strong>WordPress</strong>We’ll try more themes, WordPress.com and sites where you can’t add custom code.</li>
        <li><strong>Squarespace, Wix and Webflow</strong>We’ll try the player on published pages and show you where to paste your link or code.</li>
      </ul>
      <p><a href="/faq#embed">How to put a film on your site today</a></p>
    </div></section>
    <section id="cloud"><h2>Can I keep my films where they are?</h2><div class="faq-answer">
      <p>If you already have a library online, we’d like you to be able to use those files without uploading them all over again.</p>
      <table class="faq-facts" aria-label="Cloud storage options"><tbody>
        <tr><th scope="row">Available now</th><td><a href="/faq#storage">Cloudflare R2</a></td></tr>
        <tr><th scope="row">Planned first</th><td>Amazon S3</td></tr>
        <tr><th scope="row">Exploring</th><td>Backblaze B2 and DigitalOcean Spaces</td></tr>
      </tbody></table>
      <p>That would let you pair a film stored on Amazon with one on Cloudflare and sell them together as a program.</p>
    </div></section>
    <section id="studio"><h2>What if I store my films at the studio?</h2><div class="faq-answer">
      <p>We’re looking at ways to bring a finished film over from a storage system you run yourself, like Synology or TrueNAS.</p>
      <ol class="faq-flow" role="list" aria-label="Proposed transfer from studio storage">
        <li><strong>At the studio</strong>Pick your finished film.</li>
        <li><strong>In your cloud account</strong>Save a private copy.</li>
        <li><strong>On your site</strong>Keep streaming even when the studio is offline.</li>
      </ol>
      <p>We’re also exploring playback directly from your own server if you can keep it online.</p>
      <p><a href="#topics">Back to topics</a></p>
    </div></section>`;
}
