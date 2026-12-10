/*
 * Version number and the "What's new" panel. The panel opens once after an update (never on a
 * first visit) and any time from Settings, which also holds the vibration switch.
 */
(function (root) {
  'use strict';

  const node = typeof module !== 'undefined' && module.exports;
  const VERSION = '2.0.0';
  const SEEN_KEY = 'motiq.seenVersion';

  const RELEASES = [
    {
      version: '2.0.0',
      date: '2026-12-10',
      title: 'Motiq Free and Motiq Pro',
      items: [
        ['target', 'A free plan for every athlete', 'Your own sport-matched program, 3 form checks a month, logging, recovery and progress. Everything is still free during the beta.'],
        ['bolt', 'Motiq Pro', 'Unlimited form checks and programs: $9.99 a month, $79 a year, or $29 for a 4-month season. Founding beta prices; billing opens soon.'],
        ['users', 'Parents pay, teams cover their roster', 'Athletes under 18 never see a payment screen: a parent unlocks Pro from their own account. A paid Team plan includes Pro for every athlete.'],
      ],
    },
    {
      version: '1.9.0',
      date: '2026-12-10',
      title: 'A new website',
      items: [
        ['bolt', 'Try it before you sign up', 'The home page builds a sample week for any sport and runs a sample form check, using the same engines as the app.'],
        ['users', 'Pages for coaches, parents and every sport', 'A coach page, a parent page with a printable parent letter, and a page for each of 32 sports with its needs and a sample week.'],
        ['target', 'Contact and invite requests', 'Ask a question or request an invite from the website. Requests and messages land in the admin page, with one-tap invites.'],
        ['grid', 'Site editor for the admin', 'The admin changes the website’s words, photos, posts, FAQ and sections from a Site editor, previews it, publishes it and can undo any publish.'],
      ],
    },
    {
      version: '1.8.0',
      date: '2026-12-09',
      title: 'Team plans and a plan library',
      items: [
        ['users', 'One plan for the whole team', 'Coaches build a plan once for the team or for groups. Edit it once and every athlete’s upcoming sessions update, each scaled to the athlete: their maxes, level, age limits, injuries and equipment.'],
        ['grid', 'Week board and weight-room mode', 'Drag a session to another day for the whole team. Put today’s session on a tablet or TV with every athlete’s loads, and athletes tap their name to log.'],
        ['target', 'Plan library', 'About 50 ready-made plans for speed, strength, power, mobility, conditioning, in-season, off-season, return to play and more. Mix up to three emphases, filter, compare, and save your own version.'],
        ['bolt', 'Quick survey', 'About 8 taps builds three versions of a plan to pick from, with the reason behind each choice. Re-take it when the season starts or something changes.'],
        ['check', 'Season planner', 'Lay out off-season, pre-season, in-season and post-season, drop plans into each, and Motiq runs them back to back.'],
      ],
    },
    {
      version: '1.7.0',
      date: '2026-12-03',
      title: 'Form checker, pro level',
      items: [
        ['video', 'Check my form from anywhere', 'Every exercise with a form check has a Check my form button: in your workout, the exercise library and each how-to. The exercise comes filled in; or let Motiq work out the movement from the video and confirm it.'],
        ['target', 'Sharper and steadier', 'Steadier joints, left/right mix-ups repaired, borderline calls marked, angled cameras straightened, slow-motion clips timed correctly, and real rep speed. 8 new movements and 114 exercises now checkable.'],
        ['eye', 'Results at a glance', 'Your score, the one fix and a freeze-frame of the rep that shows it come first; charts, data, notes and 3D sit in tabs. Keep using the app while it scans.'],
        ['check', 'Fits you, and tracks fixes', 'Checks fit your age and goal, coaches can set stricter or looser standards, faults show a ✓ Fixed badge after passing twice, and Motiq reminds you to re-check a week later.'],
        ['shield', 'Everything saves', 'Every video and form check backs up to your team’s cloud automatically and stays until you delete it. Anything you were typing comes back if the app closes.'],
      ],
    },
    {
      version: '1.5.1',
      date: '2026-12-02',
      title: 'Always a way back',
      items: [
        ['undo', 'Swipe back works', 'Swiping back (or Android’s back button) now steps back through Motiq: it closes the open pop-up or returns to the page before, instead of doing nothing.'],
        ['check', 'A close button on every pop-up', 'The ✕ stays at the top while you scroll, and Save / Cancel stay pinned at the bottom of long forms. Every inner page has a ‹ back link.'],
        ['phone', 'No more stuck screens', 'Exports open the share sheet on iPhone (Save to Files, Mail…) and reports open inside Motiq with Back and Print. Reopening the app never drops you back into a half-finished form.'],
      ],
    },
    {
      version: '1.5.0',
      date: '2026-12-02',
      title: 'One fix at a time',
      items: [
        ['target', 'Fix this first', 'Every form check now leads with the one change that matters most, the rep that shows it, and a drill. The other notes wait below until it passes.'],
        ['grid', 'Your rep vs the correct rep', 'Jump straight to the rep with the problem, side by side with the target, or open it in 3D next to a correct rep.'],
        ['play', 'Faster start', 'The motion recordings now load in the background after the app opens, so the first screen comes up sooner.'],
      ],
    },
    {
      version: '1.4.0',
      date: '2026-12-02',
      title: 'Real movement in the demos',
      items: [
        ['play', 'Recorded motion', 'Running, sprints, starts and stops, backpedals, shuffles, jumps, hops, landings, squats and shadow boxing now play real motion-capture recordings of people moving, instead of hand-drawn animation.'],
        ['grid', 'New 3D body', 'The 3D view shows a smooth mannequin with real proportions, a head that shows which way the athlete faces, hands and shoes. Working muscles still light up.'],
      ],
    },
    {
      version: '1.3.0',
      date: '2026-12-02',
      title: 'Ready for your test group',
      items: [
        ['users', 'Test group page', 'Coaches get one place to run a pilot: invites with QR codes, parent consent, a quick start for any sport, weekly feedback and a clean finish.'],
        ['grid', 'Team spreadsheets', 'Download one Excel file with a summary and every set, form score, jump, sprint and PR, filtered by dates, group or athlete. Or keep a Google Sheet updated with a private link.'],
        ['target', 'Measure tools', 'Use the phone as a level to measure joint angles, or tap three points on a photo or paused video. Save the number to an athlete’s tests.'],
        ['play', 'Live coach audio (optional)', 'Rep counts, one short cue per rep and “set done”, through your earbuds. Off until you turn it on; coaches can set a team default.'],
        ['shield', 'Clearer research grades', 'Each exercise now shows how well it builds what it says, how much it carries over to sport, and how much it matters for your sport.'],
      ],
    },
    {
      version: '1.2.1',
      date: '2026-11-30',
      title: 'Fixes and a new home',
      items: [
        ['sparkle', 'Colors change right away', 'Accent color and display now apply the moment you pick them, and the accent shows across buttons and the background.'],
        ['shield', 'Fairer research grades', 'Bench press, pull-ups, rows and presses are now graded Strong for building strength, and hip thrusts Moderate.'],
        ['target', 'Motiq has moved', 'Motiq now lives at getmotiq.app, with the full demo on the front page.'],
      ],
    },
    {
      version: '1.2.0',
      date: '2026-11-30',
      title: 'Accurate and science-backed',
      items: [
        ['shield', 'Every claim has a source', 'Each exercise and rule links to its research, graded A to C, and the links are checked by machine on every update. Numbers say whether they are Measured, Estimated or a Rule of thumb.'],
        ['target', 'Built for your sport', 'Programs follow your sport, position and season phase, with baseball and softball tests and arm care that change the plan.'],
        ['heart', 'Pick your warm-up', 'Quick (about 5 min), Standard (10) or Full (15 to 20) with your sport’s injury-prevention routine, plus a warm-up-only option before practice or a game.'],
        ['video', 'More from the camera', 'A more accurate pose model, 3D angles, heel and wrist detail, bar speed from the plate, two phones at once, and “not measured” instead of a guess.'],
        ['sparkle', 'Better recording', 'Countdown, auto-stop, hands-free start, frame-rate choice, your last setup as an outline, auto-trim, coaches filming the whole team, and rep-by-rep compare.'],
      ],
    },
    {
      version: '1.1.0',
      date: '2026-11-08',
      title: 'A new look: Fusion',
      items: [
        ['sparkle', 'Frosted glass and a new look', 'Glass cards over a soft glowing background, new fonts, and big slanted numbers for your stats. Light, dark, true black and high contrast all updated.'],
        ['heart', 'Your body, glowing', 'Today shows your body lit up where you trained this week, from blue (rested) to violet (worked hard). Tap it for the full body view.'],
        ['shield', 'Warnings that mean something', 'Hard training shows in cool colors. Amber means something is worth watching, and red means it needs attention, so real problems stand out.'],
        ['grid', 'Simpler navigation', 'Today, Train, Form and Recover come first, with a floating dock on phones. Everything else is one tap away under More.'],
      ],
    },
    {
      version: '1.0.0',
      date: '2026-11-04',
      title: 'Motiq 1.0',
      items: [
        ['bars', 'A session that adapts every day', 'Today’s workout adjusts to readiness, soreness, last session’s effort and bar speed, and shows what changed. Preview and compare programs, fit one team program to everyone, plan around games, and save equipment setups.'],
        ['chart', 'Lift profiles and report cards', 'Estimated max, trend and a rep-max table for every lift, and a report card when a block ends.'],
        ['video', '8 new form checks', 'Front squat, trap bar, kettlebell swing, step-up, push press, Nordic curl, plank and lateral bound. Live coaching now covers 20 lifts.'],
        ['target', 'Deeper form feedback', 'Rep-by-rep timeline, fatigue warnings, form vs weight, refilm tips, a printable form report and fast mode for older phones.'],
        ['users', 'Coach command center', 'A Today card with what needs you, practices and games counted in training load, testing reports with norms, speed profiles, exports and quick questions for the team.'],
        ['shield', 'Privacy you can see', 'A trust center, plain-language privacy policy and terms, download your data or delete your account any time.'],
        ['heart', 'Help us test', 'Use the Feedback button on any screen to report a bug or share an idea.'],
      ],
    },
    {
      version: '0.3.0',
      date: '2026-11-04',
      title: 'Recover like a pro',
      items: [
        ['heart', 'Recover tab', 'A daily recovery score with one clear action, a sore-spot body map, 23 guided mobility and recovery flows, sleep tracking, breathing, recovery tools and game-day plans.'],
        ['target', 'Mobility plans from your tests', 'Your camera mobility tests build your plan, with range-of-motion charts and staged tendon care.'],
        ['bars', 'Programs that respect recovery', 'Recovery days and matched cool-downs in every program, growth-aware loading for youth athletes, and a lighter week when several signs trend down.'],
        ['heart', 'Heart rate from your camera', 'Measure resting heart rate in 30 seconds with a fingertip over the camera.'],
        ['play', 'Smarter 3D demos', 'Real lifting tempo, both sides, scrub and step through a rep, jump to the checked positions with their angles, and a muscle-shaped figure that lights up the working muscles.'],
        ['video', 'You vs the model', 'The 3D form-check replay lines the model up with your rep position by position and lights up joints that are off.'],
        ['sparkle', 'Your colors', 'Pick an accent color and a display mode (light, dark, true black or high contrast). Coaches can set team colors and a logo.'],
        ['chat', 'Session notes', 'Leave notes on a workout, form check or recovery day, for yourself or between athlete and coach.'],
        ['trophy', 'Stronger recruiting profile', 'Camera-measured results, form-check scores and training consistency, with your team colors on the export.'],
      ],
    },
    {
      version: '0.2.0',
      date: '2026-11-03',
      title: 'Motiq goes 3D',
      items: [
        ['play', 'Every exercise has its own animation', 'All 286 exercises now show their own movement, and the new Exercise library (Train → Exercises) lets you browse them.'],
        ['sparkle', '3D demos', 'Switch any demo to 3D and drag to turn the athlete. Side, front and three-quarter views, or let it spin.'],
        ['video', '3D form-check replay', 'Open a form check and replay your best rep in 3D next to a model rep.'],
        ['target', 'Live angles', 'Live coach shows knee, hip and trunk angles on the camera feed, coloured green, amber or red.'],
        ['heart', '3D body map', 'Check in on a 3D body you can turn, then tap the sore spot.'],
        ['bars', 'Season timeline', 'Drag the lines between training blocks in a program to reshape the season.'],
        ['search', 'Command bar', 'Press Ctrl+K (⌘K) or tap Search and type things like “log squat 3x5 225” or “move Thursday to Friday”.'],
        ['phone', 'Share to Motiq', 'On an installed app, share a video from your camera roll straight into a form check.'],
      ],
    },
  ];

  let ctx = null;

  function seen() {
    try {
      return localStorage.getItem(SEEN_KEY);
    } catch {
      return VERSION;
    }
  }
  function markSeen() {
    try {
      localStorage.setItem(SEEN_KEY, VERSION);
    } catch {}
  }

  // Should the panel open by itself? Only for someone who used an earlier version.
  function shouldShow(seenVersion, returning) {
    return !!returning && seenVersion !== VERSION;
  }

  function panelHTML() {
    const icon = ctx && ctx.icon ? ctx.icon : () => '';
    const esc = ctx ? ctx.esc : (s) => String(s);
    return RELEASES.map(
      (r) => `<section class="wn-release"><div class="wn-head"><span class="pill info">v${esc(r.version)}</span><h3>${esc(r.title)}</h3></div>
        <ul class="wn-list">${r.items.map(([ic, t, d]) => `<li><span class="wn-ic">${icon(ic)}</span><div><strong>${esc(t)}</strong><p>${esc(d)}</p></div></li>`).join('')}</ul></section>`
    ).join('');
  }

  function open() {
    markSeen();
    if (!root.Dialogs) return;
    root.Dialogs.html(
      `<h2 id="app-dialog-title">What’s new in Motiq</h2>${panelHTML()}
      <div class="dialog-actions"><button type="button" class="btn btn-primary" data-dlg-cancel>Got it</button></div>`,
      { wide: true }
    );
  }

  // Settings card: version, what's new, vibration.
  function card() {
    const M = root.Motion;
    return `<section class="card span-6"><div class="card-head"><h3>About Motiq</h3><span class="pill">v${VERSION}</span></div>
      <p class="muted" style="margin-top:0">You’re on Motiq ${VERSION} (${RELEASES[0].title}).</p>
      ${M && typeof navigator !== 'undefined' && 'vibrate' in navigator ? `<label class="check"><input type="checkbox" data-wn="haptics" ${M.hapticsOn() ? 'checked' : ''}/> Vibrate when a rep is counted or a set is done</label>` : ''}
      <button type="button" class="btn" data-wn="open">What’s new</button></section>`;
  }

  function init(c) {
    ctx = c;
    document.addEventListener('click', (e) => {
      if (e.target.closest('[data-wn="open"]')) open();
    });
    document.addEventListener('change', (e) => {
      if (e.target.matches && e.target.matches('[data-wn="haptics"]') && root.Motion) {
        root.Motion.setHaptics(e.target.checked);
        if (e.target.checked) root.Motion.haptic('tap');
      }
    });
  }

  // Called once after boot.
  function maybeShow(returning) {
    if (shouldShow(seen(), returning)) setTimeout(open, 900);
    else markSeen();
  }

  const api = { VERSION, RELEASES, init, open, card, maybeShow, shouldShow };
  if (node) module.exports = api;
  else root.WhatsNew = api;
})(typeof window !== 'undefined' ? window : globalThis);
