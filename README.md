# Motiq

A private training operating system for athletes. Log workouts, check in each morning, and get a readiness score, training-load guidance, personal records and goal tracking. It runs entirely in your browser, with no account, no server and no install. It works for individuals training on their own, and for teams: certified coaches get a team dashboard, program builder (including an AI generator), testing day, injury management and video form review.

## Features

### Look & navigation
- Dark-first "glass and glow" design: glass cards, orange-to-pink gradient accents, glowing readiness rings. Light theme is in Settings.
- Desktop has a sidebar with a handful of sections (Home, Train, Progress, Wellness, Messages, Profile, Help & FAQ). Related pages sit under pill tabs inside each section.
- Phones get a floating bottom tab bar with the first four sections. Everything else is under **More**.
- Home is one hero card (greeting, readiness gauge, today's session and one-tap actions: check in, voice log, Help & FAQ, Live coach, Breathe) plus one "what's next" card.

### Sports science (built for elite and club athletes)
- **Personal baselines.** Every marker (readiness, sleep, HRV, resting HR, soreness, stress, mood, jump height) is compared with the athlete's own last 28 days (mean ± 1 SD), shown as a "normal range" bar. Resting HR and HRV affect readiness only when they leave the athlete's own normal range.
- **Better load model.** With 5+ weeks of history, the acute:chronic ratio uses exponentially weighted averages (Williams 2017), and big jumps on last week are flagged on their own. It's labelled a guide, not a predictor, given the published criticism of the ratio (Impellizzeri 2020).
- **Age bands.** Guidance for four groups:
  - Youth (under 12)
  - Adolescent (12–17)
  - Adult (18–34)
  - Masters (35+)

  Youth growth tracking estimates maturity offset with the Mirwald (2002) formula from height, sitting height and weight, and growth velocity from repeat measurements. A growth spurt raises injury risk and trims jumping and sprinting volume in the weekly adapter. For masters athletes, back-to-back hard days are flagged.
- **Device data via CSV.** Supported data:
  - Recovery: HRV, resting HR, sleep
  - Jumps: CMJ, RSI
  - GPS: distance, high-speed running, sprints, accelerations, player load
  - Bar velocity

  Column names are matched loosely, and a name column routes rows to athletes on a team. GPS rows with a duration become sessions. Re-importing the same file doesn't duplicate anything.
- **Velocity-based training.** A load–velocity profile per lift estimates the day's 1RM from bar speed, only when the fit is good (r² ≥ 0.8).
- **More risk signals.** Jump height down (CMJ z ≤ −1.5), several markers outside the athlete's normal range, a jump in high-speed running, a growth spurt, and masters athletes with back-to-back hard days.
- **Evidence library.**
  - Exercises carry a research grade (A/B/C) with short citations. Example: Nordic hamstring curls, van Dyk 2019.
  - Every "why" breakdown has a "science behind this" section.
  - Settings → Advanced and Progress open the full library.
  - The citations should be reviewed by a qualified sports scientist.

### Smart coaching
- **The why behind every number.** Tap the readiness ring, the training-load card or the injury-risk chip to see each factor's points (for example "Sleep 30 / 35"), what's holding you back most, and one tip.
- **Injury early warning.** One risk score built from load spikes (ACWR), repeat soreness on the body map, recent pain, short sleep, low readiness, monotonous training and active injuries. It shows on Home, Progress and the coach's roster and alerts.
- **Voice logging.** Say "3 sets of 5 squats at 225, then bench 3 by 8 at 185" or "ran 3 miles in 25 minutes, felt like a 7". The app works out the activity, sets, reps, weight, distance, time and effort, and shows a preview before saving. Speech uses the browser's built-in recognition; where that's blocked you can type instead.
- **Adaptive plan.** Once a week the plan reviews the last 7 days (finished vs missed sessions, readiness, soreness, pain, load) and reshapes the next 7:
  - a recovery week when risk is high;
  - a lighter week after missed sessions;
  - a little more load or one more set after a strong week;
  - a taper the day before games;
  - exercise swaps around sore areas.
  Each change says why and can be undone. You can turn it off in Settings.
- **Training partners.** Pair with a teammate to compare streaks and sessions this week and send nudges (limited to 3 a day). Partners see effort only, never health data.
- **Main goals that change how the app works.** There are 16 goals in three groups:
  - **Performance:** faster, stronger, jump higher, endurance, agility, muscle
  - **Health & fitness:** come back from injury, stay injury-free, move better, get leaner (18+), stay fit, build a habit
  - **Competition:** make the team, get recruited, peak for a competition, stay sharp in-season

  Each goal can carry a measurable target (for example a 40-yard dash time by a date), tracked automatically from tests, lifts, workouts or check-ins. The goal changes:
  - **How the weekly plan progresses:** more load, extra quality sets, more conditioning volume, conservative progression, an in-season hold, or a taper before a competition date.
  - **How sensitive injury warnings are:** up to 40% more sensitive when coming back from injury.
  - **The program builder's starting point:** goal, focus areas and season phase.
  - **What's tracked on Home and Progress.**

  The Goals page shows a "How this goal shapes Motiq" panel.
- **10-second check-in.** Four taps: sleep, energy, body and stress, with a live readiness preview. "More detail" opens the full body map, and choosing "Pain" sends you there automatically.
- **Simpler layout.**
  - Home shows readiness, today's session and one "what's next" card.
  - Movement screen and records live inside Progress.
  - Rarely used settings (data export, erase, API key, demo team) sit under **Advanced**.

### Three ways to use it (no coach needed)
The first screen asks how you'll use Motiq. You can change it any time in Settings, and switching keeps your data.
- **On my own:** the full athlete experience without any coach or team features. You get check-ins, logging, programs (built-in or AI), your own workout builder and scheduling, form analysis, the movement screen, progress, goals and a Health tab where you log your own injuries. There are no messages, sharing or team wall.
- **Athlete on a team:** everything above, plus workouts, programs, messages and feedback from your coaching staff.
- **Coach:** set up the team roster and prescribe. Only the head coach and staff with a verified certification can give athletes programs (below).

In team mode, the **Athlete / Coach** switch in the top bar shows both sides of the same data on one device.

### Whole-body view (Progress › Body, and each athlete on a coach's Team page)
One place that looks at the body as a whole over months and years, built to keep athletes healthy rather than just track workouts.

- **Balance map:** a front/back body map coloured by findings from every source: pain and soreness, injuries, left/right gaps, screen results, form-check faults, load spikes and training gaps. Tap an area to see why. **Connected findings** link areas where two or more sources point to the same root cause (for example a stiff ankle, knees caving in the squat video and knee soreness).
- **Training balance:** push vs pull, knee- vs hip-dominant, single-leg vs two-leg, planes of movement, and missing patterns (Nordics, adductors, calves, rotation) over 4 and 12 weeks, from the lifts actually logged.
- **Load by body area:** the 7-day vs 4-week load for knees, hamstrings, lower back, shoulders and more, so a spike in one area shows up even when total load looks normal.
- **Prevention:** an injury-risk profile and prevention plan for each sport (FIFA 11+ style warm-up, Nordics, Copenhagen planks, landing and ankle work, the thrower's routine, neck work…) with weekly targets and compliance; **strength ratios** (hamstring:quad, adductor:abductor, shoulder ER:IR, pull:push) against published thresholds; and **pain monitoring** with the 0–10 pain-monitoring model (green/amber/red).
- **Prevention autopilot:** programs (self-assigned or from a coach) get balance fixes, the sport's prevention warm-up and "your prep" drills for the top two priority areas added automatically.
- **Timeline:** a lifetime body record (injuries, pain, screens, tests, jumps, form checks, programs) filterable by area, exportable as text or CSV for a physio, plus a **pattern finder** that spots repeat trouble in the same area and what came before it (load jumps, short sleep, games), 2-year trends and season-vs-season comparison.
- **Check-ups:** a body report card every 10 weeks with targets for the next block, health maintenance (sleep consistency, illness, a RED-S energy check), camera mobility tests, the body blueprint, and a **season yearbook**. Home shows a one-line **morning body brief**.

### Camera tests (mobility and the movement screen)
- **Mobility by camera:** knee-to-wall ankle bend, straight-leg raise and shoulder flexion measured in degrees from a short clip, left and right, with norms and tighter-side flags.
- **Camera-scored screen:** the overhead squat, step-down, single-leg balance (time and sway), knee-to-wall and a **LESS** drop-landing score (front and side clips combine) can be scored by the camera and fill the screen form.
- **Extra screen tests:** Y-balance reach (with a calculator from the three reaches and leg length) and the LESS landing test.
- **Real change vs noise:** rescreens mark each change as a real gain, a real drop or within normal test-to-test noise (minimal detectable change).
- **Tester mode** for coaches: run one station for the whole team, then the next; results land in each athlete's screen for the day.

### Camera jump testing
- Progress (or a coach's athlete page) › Jump testing › **Test with camera**: film a countermovement jump, a single-leg jump on each leg, or a drop jump on any phone. Pose tracking finds the toes, a parabola fitted to each flight gives takeoff and landing to a fraction of a frame, and height comes from flight time (g·t²/8), the same method as jump mats.
- Drop jumps also give ground contact time and **RSI** (height ÷ contact). Slow-motion clips (×2/×4/×8) are detected from the jump arc and corrected automatically.
- Results save as CMJ, RSI and single-leg jump metrics, next to CSV-imported force plate data, so they feed normal ranges and the readiness picture. Warnings flag bent-knee landings, missing feet and low frame rates.

- **Record with camera check:** recording in the app first checks the setup live (whole body in frame, distance with room to jump, side-on angle, phone level and still, light, frame rate) and only unlocks recording once everything is green. The setup is remembered per test so next time matches.
- **Precise mode** (on by default) analyses 60 frames a second. Do 3 jumps per video: the result shows the best, the middle value and how consistent the jumps were (CV), and says whether the change since last time is bigger than normal test noise (MDC from published test error, or from the athlete's own repeat tests once there are 3).
- **Jump mat / force plate check:** enter the reference device's reading next to a camera test. After two or more, the jump card shows the camera's average bias and 95% limits of agreement (Bland-Altman).
### Left vs right (asymmetry)
- The **Left vs right** card pulls side-to-side numbers from single-leg hop tests (new tests in Progress), camera single-leg jumps and the two-sided movement screen tests, and shows a limb symmetry index for each (weaker ÷ stronger; 90%+ is the usual target, gaps of 10% and 15% are flagged).
- When the legs or arms have a clear weaker side, programs steer toward it: one extra set on that side is added after each one-sided strength or power exercise when an athlete adds a program, and coaches get a "weak-side set" checkbox when assigning.

### Force-velocity profile
- Progress › **Force-velocity profile**: enter squat-jump heights at 3–5 loads (from a jump mat, force plate or the camera test). The Samozino method turns them into max force (F0), max velocity (V0), max power and the athlete's profile versus the optimal one for their power and push-off distance.
- Under 90% of optimal is a force deficit, over 110% a velocity deficit. The program builder uses it: a force deficit makes main lifts heavier (3–4 reps at 85%+), a velocity deficit adds jump squats or ballistic work and moves main lifts lighter and fast. Athletes get it automatically; coaches pick the emphasis in the builder. Profiles older than 6 months stop steering until retested.

### Criteria-based return to sport
- Every injury (concussions keep their graduated stages) gets a return-to-sport checklist instead of a date: pain-free for 7 days, strength symmetry 90%+, single-leg hop symmetry 90%+, a clean camera landing screen, jump height back to 90% of the pre-injury normal, and full sport training without symptoms. Upper-body injuries use pain, strength and sport.
- Each criterion is checked against the athlete's own data since the injury where the app has it. Any coach signs criteria off (overriding one that the data doesn't support needs a confirmation and is marked). When all are signed off, **Clear to return** clears the injury and messages the athlete.

### Pro mode (elite teams)
- One switch (Settings › Team policy for the head coach; Settings › Preferences when training solo) turns Motiq into a data-first tool: no badges, streaks, confetti, challenges, team wall, training partners or recruiting profile, and denser screens. PRs show as a short note instead of a celebration.
- Turning it on for a team also makes athletes' own workouts and programs need coach approval (the head coach can change that back).

### Supplements & anti-doping
- Wellness › Fuel has a supplement list. Each product is marked NSF Certified for Sport, Informed Sport, not certified, or not sure, with links to check it on NSF Certified for Sport, Informed Sport and Global DRO (medications).
- Products in high-risk categories (pre-workout, weight loss, muscle building / hormone, known banned stimulants) are flagged, and under-18s are told to check with a doctor or registered dietitian.
- Uncertified or high-risk products show on the coach's Needs attention list.

### Staff certifications and who can prescribe
- **The rule:** only the head coach, or a staff member with a current certification the head coach has verified, can give athletes workouts and programs. Everyone else can still build them; theirs go to **Training › Approvals** instead of straight to athletes.
- **What counts as prescribing:** assigning a workout or program, applying an AI-built program, editing an assigned session, and coach-assigned movement prep. Messages, form cues, test results and calendar events are open to all staff.
- **Roles:**

  | Role | Assigns programs |
  |---|---|
  | Head coach | Always |
  | Strength & conditioning, assistant / position coach, athletic trainer, physio | With a verified prescribing certification |
  | Dietitian, sports scientist, intern / graduate assistant | Never: drafts for approval |

  The head coach can also set any certified-role staff member to "Drafts only".
- **Certifications:** CSCS, NSCA-CPT, SCCC, NASM-CPT, ACE-CPT, ACSM, USAW, USATF, ATC, PT/DPT, NFHS or state licence, sport governing-body licences, or "Other". Each can have a number, an expiry date and a photo or PDF of the certificate (stored on the device).
- **Status:** self-reported → verified (the head coach checks it with the issuing body and taps Verify) → expiring (reminders from 60 days out) → expired (back to drafts only; programs already assigned keep running).
- **Team policy** (Settings, head coach): which certifications unlock prescribing (default CSCS, SCCC, USAW, NSCA-CPT, ACSM-EP, USATF, ATC, PT/DPT) and whether athletes on the team can add their own workouts and programs freely, only with coach approval, or not at all. People training solo aren't affected.
- **Approvals:** the head coach or any certified coach reviews what's in it, approves it or sends it back with a note. AI-built programs are labelled. Athletes see their own pending items on My plan.
- **Prescribed by:** every session shows who prescribed it and who approved it, with their verified credentials.
- **Staff PIN:** each coach can set a 4-digit PIN that's needed to switch to them on a shared device. It's a speed bump, not security: real enforcement needs accounts and server-side checks.

### Help, tours and "What is this?"
- Tap **ⓘ** next to any score (readiness, load, ratios, form checks, bar path, confidence, screen changes) for a plain-language explanation, what good looks like, and for form checks a short animated good-vs-fault demo.
- Each main screen has a short **tour** the first time it opens; replay any of them from Help.
- The demo team's linebacker (Taylor) has six months of history: a preseason load spike and hamstring strain, pain monitoring through the return, Nordics bringing the hamstring:quad ratio back up, three screens, mobility tests, report cards and a first form check for then-vs-now.

### Help & FAQ
- About 35 fixed, reviewed answers in eight topics: getting started, readiness, training and load, soreness and injuries, food/water/sleep, nerves, coaching and privacy.
- Search as you type (e.g. "sore knee", "ACWR"), or filter by topic. Each answer links to the page that helps.
- Athletes and coaches see their own questions. Athletes on a team can jump to messaging their coach when nothing matches.
- Pain, head injuries and anything medical point to a professional. Content lives in `src/faq.js`.

### Team calendar
- A month grid plus an upcoming list covering games, meets and races, practices, lifts, film sessions and travel.
- Planned training sessions appear on the calendar too.
- **Coaches** add team or group events (optionally repeating weekly) and athletes get a message. Coaches take **attendance** (present, late, excused, absent), and athletes see their attendance rate.
- **Athletes and solo users** add personal events.
- **Game-day awareness:** a session the day before a competition suggests a taper (fewer sets, same speed), game day is a primer only, and the day after focuses on recovery.

### Recruiting profile
- A shareable athlete page: class year, height and weight, school, GPA, bio, achievements, film links and highlight videos.
- **Test results entered by a coach on testing day are marked "Coach-verified."** Athletes' own entries show as self-reported.
- Also shows estimated maxes and the movement screen score. Each section can be shown or hidden.
- Share it as a downloaded web page, a copy-paste email version for college coaches, or print / PDF.

### Wearable sync (WHOOP, Garmin, Oura, Polar)
- **Settings › Devices:** athletes tap Connect, sign in to the brand once, and sleep, HRV, resting heart rate, recovery and workouts sync by themselves (last 30 days on connect, then new data by webhook or whenever the app opens).
- Device numbers fill the morning check-in (sleep, HRV, resting HR), feed readiness and personal baselines, and synced workouts count toward training load with an RPE estimated from heart rate. The same session from two brands or a file import is only logged once.
- **Coach view:** a Devices card on each athlete page shows HRV and resting HR against the athlete's normal, sleep and recovery, plus a 14-day HRV trend. HRV more than 15% below normal, under 6 hours of sleep or device recovery under 34% shows up as a flag on the team list.
- Tokens stay on the server (Supabase `wearables` function); the app never sees them. Setup: [docs/WEARABLES.md](docs/WEARABLES.md).

### Accuracy and science (v1.2)
- **Every claim has a source:** all exercises, programming, warm-up, sport and camera rules link to graded sources (`src/sources.js`, `src/evidence.js`). Where no study exists the app says *coaching practice*.
- **Checked by machine:** `tools/verify-citations.js` looks up every DOI (Crossref) and PubMed ID in CI; `tools/claims-audit.js` fails on any research-style number in the app that isn't registered with a source; `test/guidelines.test.js` audits every program the builder can make against published limits (`src/guidelines.js`).
- **Science review:** coaches mark claims reviewed, the head coach approves, reviews expire after a year; CSV export for an outside reviewer; reference ("golden") programs compare the builder with the coach's own programming.
- **Sport specific:** needs analysis per sport, baseball/softball by position (pitcher, catcher, hitter), off/pre/in/post season phases, baseball tests and arm-care signals that change the program.
- **Warm-up length:** Quick (~5 min), Standard (~10) or Full (~15-20, with the sport's whole prevention routine). Coaches can set a minimum and a weekly prevention target; "warm-up only" for before practice or a game.
- **More camera data points:** larger pose model for saved clips, 3D joint angles from world points, heel/toe/wrist detail, real frame timestamps, blur detection, and *Not measured* (left out of the score) when a joint wasn't clearly seen.
- **Bar speed from the plate:** tap the plate, Motiq sizes it from its 45 cm diameter and tracks it for mean/peak speed, range and drift per rep (`src/bartrack.js`).
- **Two phones at once:** clips of the same set are synced from the movement itself, reps paired and 3D points merged.
- **Camera accuracy page:** coach agreement per check (Beta under 80%), sessions against reference devices (bias and 95% limits), and the simulated lab test.
- **Recording options:** visual countdown, auto-stop, hands-free start/stop (hands above head), frame-rate presets, outline of last setup, grid and level line, lens/zoom/focus/exposure/torch where the browser allows, auto-trim, coach filming one athlete after another, and rep-by-rep video compare.
- **Trust labels:** numbers are marked Measured, Estimated or Rule of thumb.

### Camera accuracy
- **Camera check before recording:** form checks and jump tests can be recorded in the app. A live checklist (in frame, distance, angle, level, light, frame rate, phone still) must be all green for a second before recording unlocks, and the setup is saved so the next session films from the same spot.
- **Size calibration:** 📏 on the video player: tap both ends of something of known size (bumper plate 45 cm, a tape measure, a box) and distances and bar speed use that instead of the athlete's height.
- **Second angle:** after a side-on check the app asks for the front-on angle (and the other way round) and combines both.
- **Precise mode:** analyse up to 60 frames a second instead of 30.
- **Repeat reliability:** form score changes are compared with how much the reps varied, so "up 6" is called a real change only when it beats the noise.
- **Validity:** each check has a **Right? Yes / No**. The checks card shows how often the camera agreed with a coach's eye for that lift and which check is least reliable.
- **Cloud copies:** shared form checks and live sets upload their video and tracked poses to private cloud storage (needs the latest `supabase/schema.sql`), so the coach can replay them on their own device.

### Live camera coaching
- Set the phone down and move. The app tracks your body on the device, counts reps as they happen, grades each rep with the same rules as video analysis, and shows a short cue ("Sit deeper") and the rep count on screen. No spoken cues.
- Works for squat, lunge, Bulgarian split squat, push-up, deadlift, Romanian deadlift, overhead press and the jump-landing screen.
- **Camera setup check:** before and during the set it shows what to fix on screen: feet or head cut off, too far away, off to the side, too dark, or filming from the wrong angle for the lift.
- **Inside the workout:** in Live workout mode, lifts with a form check get a **🎥 Coach me live** button. The camera counts the set's reps, cues each one, then logs the reps to that set with a form score and saves the set as a form check.
- A set summary shows the main thing to fix, and the set can be saved as a form check.
- **Set replay:** every live set is recorded (at up to 60 fps) and saved with its reps, so between sets the athlete can rewatch it at 0.25×, 0.5× or 1× and jump straight to any rep. Last live set › **▶ Replay set**. If the set is shared, the coach can replay it on their own device too.
- The camera needs the app open in its own tab: embedded previews block camera access.

### Wellness: Fuel, Mind, Health
- **Fuel:**
  - A food log with 60+ common athlete foods, custom foods, and a photo estimate with Claude (optional).
  - Daily calorie, protein and carb targets from body weight and training, plus a water counter.
  - Pre- and post-workout guidance, and a **sweat-rate test** that tells you how much to drink.
- **Mind:**
  - Guided breathing with an animated circle: box breathing, the physiological sigh, 4-7-8, energize and steady.
  - An editable pre-competition routine checklist and cue words.
  - Step-by-step visualization scripts.
  - A journal (daily, before competing, after competing) with confidence, focus and energy ratings, trends and a streak.
- **Health:** injuries, return-to-play and recovery tips.

### Challenges
- **Individual challenges** (everyone chases a target, with a leaderboard) or **team goals** (everyone adds up).
- Counted automatically from workouts, minutes, distance, check-ins or mental-skills sessions, or logged manually (e.g. push-ups).
- Templates, a pace marker, celebrations and team-wall posts when someone finishes. Athletes can start personal challenges.

### Weekly summary
- Every athlete gets a weekly recap: sessions, time, load vs the prior week, readiness, sleep, PRs, planned sessions completed, protein, mental-skills work and challenges.
- Plain-language **wins** and **focus for next week**, including upcoming games.
- It appears on Today and Progress, with a full recap page and week-by-week history.
- Coaches see each athlete's recap. With Claude connected, it can write a personal note.

### Movement screen (initial testing)
A 10-minute baseline of how someone moves, in 8 simple tests scored 0–3 (pain = 0):

| Area | Tests |
|---|---|
| Mobility | Overhead squat · Knee-to-wall ankle test (L/R) · Toe touch · Shoulder reach (L/R) |
| Balance & control | Single-leg balance, eyes closed (L/R) · Step-down knee control (L/R) |
| Strength & endurance | Push-ups · Plank hold |

- **Instructions and targets:** each test has step-by-step instructions and clear criteria. Where a camera helps, a 📐 **Film it** button opens form analysis.
- **Demo animations:**
  - Every test card has a looping demo of an animated figure doing the test, with its props: wall, step, stick and tape.
  - Tap it for a full player with a **Good form / Common fault** toggle, pause, 0.5× speed, on-screen checks (✓/✗), timers and rep counters.
  - A link searches for real videos. The results page has ▶ Watch the test next to each priority.
- **Results:** a total score, a score for each area, flags for left/right gaps and pain, and a ranked "What to work on" list. Each item comes with drills from the exercise library (ⓘ shows how to do them).
- **Movement prep:** one tap turns the results into a 12-minute routine, scheduled 3× a week for 4 weeks. Coaches can assign it to an athlete.
- **Rescreens:** each new screen shows the change per test against the last one.
- **Coaches:** a team table (Performance → Movement screens) shows who's screened, scores by area, top priorities and who's due. Coaches can run the screen for any athlete.
- It's a screening tool, not a diagnosis.

### AI program builder
Athletes and coaches can describe what they want in plain words, e.g. *"6 weeks, 3 days a week, 45 min, dumbbells only, get faster for soccer, sore left knee, no jumping"*, then fine-tune goal, level, weeks, days, minutes, equipment, focus areas and areas to avoid.
- **Built-in generator** (no key needed): picks exercises by movement pattern, equipment and body stress, avoids painful or injured areas with safe substitutes, and adds progression and deload weeks.
- **Generate with Claude** (optional): add an Anthropic API key in Settings and Claude designs a fully custom program. It streams back as structured JSON that the app validates against a strict schema. The key is stored only in that browser and never exported.
- **Preview before saving:** week-by-week tabs, editable progression (% per week, reps, RPE, deload every N weeks), change days, drop a session, regenerate for a different variation, then save to the library or assign it. Athletes pick a start date; coaches assign to athletes or whole groups.

### Built for the sport, the position and the athlete
- **Sport profiles for all 57 sports** (`src/sports.js`), grouped into 17 families (collision, field, court, ice, bat, racket, golf, combat, aquatic, running, cyclic, sprint/power, acrobatic, climbing, snow, gym, mind-body). Each sets the speed work (acceleration, top speed, cutting, lateral), jump volume, rotational and lateral power, arm care, neck and grip work, conditioning by energy system, the built-in prevention routine and in-season rules.
- **Positions** change the plan: pitchers get arm care every session and landmine press instead of heavy overhead pressing, linemen get starts, sled work and neck strength, goalkeepers get lateral power and reactions, distance runners skip Olympic lifts, and more.
- **Age and level limits:** youth (under 13), teen and adult groups plus experience cap jump contacts, sprint metres and exercise difficulty. Beginners and youth never get Olympic lifts or depth jumps; youth lift for 8+ reps at moderate effort.
- **286 exercises**, each with a demo, setup, three cues, the common mistake, movement pattern, equipment, sport tags, positions and easier/harder versions.
- **"Why this exercise"** on every generated item, and **program checks** that flag anything that doesn't suit the athlete (running for swimmers, lifts above their level, no arm care for throwers, no braking or landing work for team sports, a missing squat/hinge/single-leg/push/pull, too many jumps or sprints) with a one-tap fix.
- An automatic test builds every sport × goal × level × age combination (over 2,500 programs) and checks these rules on each.

### Feedback that learns
- **RPE that learns:** lifters can rate each set (RPE). When the camera measured the set's bar speed, the app compares the two and learns whether the athlete rates sets harder or easier than they really are, and next-weight suggestions correct for it.
- **Session feedback:** finishing a session asks if it was too easy, about right or too hard, and records the real time taken. Repeated "too hard", "too easy" or long sessions turn into a one-tap suggestion to make upcoming sessions lighter, heavier or shorter.
- **Swap reasons:** swapping an exercise asks why (pain, no equipment, too hard, too easy, preference), reorders the options to match and shows the coach. Pain sends the coach a note.
- **Jump, sprint and throw counters:** weekly totals against the athlete's age and level limits, with a warning when a week jumps more than 30% over the previous three.

### Smarter sessions
- **Auto-adjust:** when readiness is low or pain is reported, the session offers a reduced or recovery version (fewer sets, lighter %1RM) with the reasons. The athlete can apply it or keep the plan.
- **Exercise swaps:** ⇄ offers alternatives that fit the athlete's equipment and avoid sore or injured areas. Items that conflict with an injury restriction are flagged.
- **How-to:** ▶ next to any exercise (in workouts, the workout builder and program previews) plays an animated demo of that exercise with setup, three coaching cues and the most common mistake, plus a video search link. All library exercises have one; custom names get the closest match ("DB bench press" plays the bench press). Form checks, camera tests and jump tests have a ▶ Watch how it's done button too.
- **Live workout mode:** full-screen, one exercise at a time with big set buttons, a **plate calculator** (lb or kg plates per side), rest timer and **interval timer** (work/rest/rounds with beeps).
- **Coaches can edit** any assigned session (date, exercises, note to the athlete), filter the calendar by **group** and assign to groups.
- **Deleting and removing:**
  - Athletes can delete any logged workout (Today or History).
  - Coaches can delete workouts from an athlete's page.
  - Deleting a workout logged from a planned session puts that session back on the plan as not done.
  - Coaches can remove any assigned session (✕ or Remove), or the rest of a program. Athletes can remove sessions from programs they built themselves; coach-assigned sessions use Skip, so the coach is told.
  - Deleting a program offers to clear its upcoming sessions too.

### Progress, testing & team culture
- **Progress tab:** check-in and training streaks, badges, estimated-1RM chart per lift, test result charts, body weight and readiness trends, records.
- **Guided testing day:** pick a battery (speed & power, full combine, strength, youth, return-to-sport hops, fitness). Tests run in the NSCA order (non-fatiguing, agility, power and strength, sprints, endurance, conditioning) with instructions, rest and the right number of trials per athlete; the best trial is saved, and PRs are flagged before saving.
- **Camera sprint timer (10, 20 and 40 yards):** stand the phone on the finish line and the app times the torso crossing the middle of the picture to a fraction of a frame. Start with a hand start (press record as they move) or from the athlete's first movement in the video; slow-motion video is supported.
- **Testing day (quick entry):** coaches enter results for the whole team (vertical jump, broad jump, 10/40 yd dash, pro-agility, 1RM lifts, mile, push-ups…). This gives **leaderboards** by test and group, and a tested 1RM then drives %1RM loads.
- **PRs are detected automatically** from logged workouts and tests, with confetti and a post on the **team wall**. Coaches post shout-outs, and teammates react 🔥.
- **Weekly coach report:** a printable summary of compliance, load, readiness, pain, injuries, PRs and missed sessions.

### Health
- **Injury log and return-to-play:** status (out / limited / full), restrictions (no jumping, no overhead, no running…) that flag conflicting exercises, and an expected return date.
- **Concussion protocol:** the standard 6-stage graded return, with at least 24 h per stage and medical clearance required before full contact.
- **Recovery & fuel:** hydration and fuel ratings in the check-in, daily protein/carb/fluid targets from body weight and load, and sleep and recovery nudges.
- **Cycle tracking** (optional, private by default): phase-aware tips, shared with the coach only if the athlete opts in.

### Platform
- **Coaching staff:** head coach, assistant, strength & conditioning, athletic trainer, physio, dietitian, sports scientist, intern. Prescribing follows the certification rules above. Switch staff from the top bar (with an optional PIN).
- **Coach setup wizard:** team name, roster (paste names), groups and staff in one screen.
- **Guardian consent:** athletes under 18 stay hidden from staff until a parent or guardian approves in the athlete's Settings.
- **Privacy controls:** share check-in notes, auto-share form checks, cycle sharing. **Download my data** / **Delete my data** per athlete.
- **Watch import:** GPX and TCX files from Garmin, Coros, Polar, Suunto, Apple Health exports or Strava bring in distance, time, climb and heart rate. RPE is estimated from heart rate.
- **Accessibility:** skip link, keyboard focus styles, labelled controls, focus moves to new content, reduced-motion support.

### Form analysis (movement tracking)
Record a set on your phone and Motiq analyses it **on-device**. The video never leaves the phone.

- **Exercises:** squat, deadlift, Romanian deadlift, lunge, Bulgarian split squat, bench press, push-up, overhead press, bent-over row, pull-up, hip thrust, power clean, **jump-landing screen** (knee valgus, soft landing, symmetry), **cutting** (knee and trunk on the plant), **sprint start** (drive angle, shin angle, rising too early, arm drive) and running form.
- **How it works:** [MediaPipe Pose Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker) tracks 33 body points in every frame. `src/movement.js` turns those into joint angles and positions, counts reps, and scores each rep's key moment (bottom of a squat, start of a deadlift, lockout of a press, foot strike for running) against form rules.
- **What it checks:**
  - **Squat:** depth, torso angle, heels, knee tracking and hip shift (front view), tempo
  - **Deadlift:** back angle, bar over mid-foot, shoulders over bar, hips rising with the chest, lockout
  - **Romanian deadlift:** soft fixed knees (not squatting it), hinge depth, bar close to the legs, lockout, lowering tempo
  - **Lunge:** front and back knee depth, torso, knee travel, knee tracking
  - **Bulgarian split squat:** depth, torso, front foot distance from the bench (shin angle), knee tracking (front view)
  - **Bench:** bar to chest, wrists over elbows, touch point, lockout, glutes staying down
  - **Push-up:** depth, body line (sag or pike), lockout
  - **Overhead press:** lockout, bar over mid-foot, back lean
  - **Row:** torso angle, body swing, range of motion · **Pull-up:** chin over the bar, full hang, kipping · **Hip thrust:** lockout, shin angle, lower-back arch · **Power clean:** full extension, bar close, elbows in the catch
  - **Cutting:** knee caving on the plant, trunk lean, plant width, sinking the hips · **Sprint start:** drive-phase lean, rising too early, shin angle, arm drive
  - **Running:** cadence, overstriding, knee bend at landing, forward lean, vertical bounce, foot strike, arm carriage
- **You vs target:** a target figure (green dashed) is built from *your own limb lengths*, anchored at your feet, in the ideal key position. It is drawn over your actual position as an overlay or side by side, with numbered markers on the joints that need work. The same target ghost appears on the video at each rep's key moment.
- **Video player** with a live skeleton overlay (colour-coded problem areas, live joint angle, rep counter), 0.25×/0.5×/1× speed, and an angle-over-time chart with a rep strip (tap to jump).
- **Recording quality:** each analysis warns when the body was out of frame for much of the clip (and says what to change) or when the camera moved. The Analyze dialog links to a live setup check before you film.
- **Form check shapes the program:** a failed check (for example knees caving on squats) adds the matching corrective drill to the warm-up of upcoming sessions that include that lift, and holds the weight on it at the last load you trained. Both come off automatically once a re-check of the lift passes, or when the athlete or coach taps **Mark as fixed**. Sessions already under way are never changed, and faults older than 6 weeks stop counting. Logic in `src/formplan.js`.
- **Accuracy testing:** `npm run accuracy` scores the checker against simulated reps with known faults, clean and with tracking noise. **⬇ Pose data** on any form check downloads the tracked movement with blank labels; a coach marks each check good or bad and `node tools/accuracy.js <folder>` reports accuracy, faults caught and false alarms per check on real footage.
- **Video quality layer** (`src/vision.js`): short tracking dropouts are filled, jitter is smoothed, and a tilted phone is detected from the floor line and straightened before measuring. Every check gets a **confidence** (how clearly the joint was seen, whether reps agreed, framing, camera angle); a low-confidence fault is shown as "check again" and never changes the program.
- **Real units:** with the athlete's height, rep speed is shown in m/s and the **bar path** (from the hands) in centimetres, drawn on the video.
- **Two angles:** film the same lift side-on and front-on and the two are combined into one report, each check taken from the angle that sees it best.
- **Body blueprint:** limb proportions from side-on clips; long thighs relax the squat lean target so the targets fit the athlete's build.
- **Then vs now:** a ghost replay of the best rep from the first check and the latest, aligned at the feet and scaled to the same leg length.
- **Filming guide:** a phone-placement diagram for each exercise, and a body outline on the live camera until you're framed.
- **Suggestions:** a coaching cue and a drill for every issue, ordered by severity. Coaches can add their own cues, which appear first and also go to the athlete's messages.
- **Input:** athletes log the weight, reps and how it felt, and anyone can post comments pinned to a moment in the video. You can re-run the analysis as a different exercise or camera angle, then send it to the coach.
- **Rep speed:** bars show how fast each rep came up, and a large slowdown is flagged (a sign of a grinding set).
- **Form trends:** score-over-time charts for each exercise with two or more checks.
- **Drawing tools:** ✏️ Draw lets coaches and athletes mark up the video with lines, angle measurements (with live degrees) and freehand, in several colours. Drawings save as comments pinned to that moment and reappear during playback.
- **Coach:** a Form tab with every shared form check and "New" badges, plus form checks on each athlete's page.

Accuracy notes: film straight side-on (or front-on for knee tracking) with your whole body in frame and the camera steady. Joint positions from a single camera are estimates. Spine rounding and elbow flare can't be seen reliably, so those are left to coach review. The demo team's form checks use simulated movement, and their skeletons play without a video.

MediaPipe files are vendored in `vendor/mediapipe/` (Apache-2.0), so analysis works offline and without any server.

### Prototype limitations
Everything is stored in the browser (`localStorage` for data, IndexedDB for videos). The coach and athlete views share one device's data, and you switch between them with the toggle. These need a backend you create (e.g. a Supabase or Firebase project):
- **Real accounts and cross-device sync:** auth, database and video storage. `src/media.js` and the state layer are written so a backend can be dropped in.
- **Push notifications:** these need a push service and server-side keys. Today, alerts appear in-app with badges.
- **Guardian consent by email:** today the guardian ticks the box on the athlete's device.
- **Claude requests from a server:** the optional AI mode currently calls Anthropic directly from the browser with a user-supplied key. A production version should proxy through a server.
- **Apple Watch / Apple Health sync:** needs a native iPhone app (planned). WHOOP, Garmin, Oura and Polar sync directly today.

## Turning it into an app

See [docs/APP_ROADMAP.md](docs/APP_ROADMAP.md) for the plan (Capacitor + Supabase, club teams first) and the checklist of what to set up.

## Run it

```sh
npm start          # serves on http://localhost:8080 (uses python3)
# or any static server, e.g. npx serve .
```

You can also open `index.html` directly in a browser. Everything works except offline caching, which needs `http(s)`.

To deploy, publish the repo root to any static host (GitHub Pages, Netlify, Cloudflare Pages).

Accounts, team sync and Claude through the team's server use Supabase. One-time setup is in [docs/CLOUD_SETUP.md](docs/CLOUD_SETUP.md). Clear `url` in `src/cloud-config.js` to run fully offline.

## Test

```sh
npm test           # node --test, no install needed (Node 18+)
npm run accuracy   # form checker accuracy on simulated reps (or: node tools/accuracy.js <labelled pose files>)
```

## Project layout

```
index.html            app shell + dialogs
src/dialogs.js        in-app confirm/prompt/copy dialogs (native ones are blocked in embedded previews)
src/core.js           pure logic: sports catalog, load, ACWR, readiness, body areas, coach flags, demo team
src/body.js           clickable front/back body map (inline SVG)
src/media.js          video storage (IndexedDB)
src/movement.js       form analysis engine: angles, rep detection, exercise rules, target poses, camera setup, simulator
src/vision.js         video quality: gap filling, smoothing, tilt correction, confidence, height calibration, bar path,
                      two-angle combine, body blueprint
src/camtests.js       camera-scored mobility and screen tests (knee-to-wall, leg raise, shoulder, OHS, step-down,
                      balance, LESS)
src/mobility-ui.js    camera test dialog, mobility and blueprint cards, filming diagrams
src/balance.js        whole-body map, training balance, body-area load, prevention autopilot for programs
src/prevention.js     sport injury-prevention plans, strength ratios, pain monitoring
src/timeline.js       lifetime body record, export, pattern finder, long-range trends, season compare
src/checkup.js        report cards, health maintenance, energy check, morning brief, season yearbook
src/body-ui.js        Body screens: Balance, Prevention, Timeline, Check-ups
src/explain.js        "What is this?" glossary and animated demos
src/exercise-demo.js  animated how-to demos for every exercise: posable figure, props, agility courses, player
src/exercise-howto.js setup, cues and common mistake for every exercise, and name matching to the demos
src/tours.js          first-visit screen tours, replay from Help
src/demo-rich.js      six months of history for the demo team's linebacker
src/accuracy.js       form checker accuracy: labelled cases, noise, per-check report, pose-data export format
src/formplan.js       form-check faults -> corrective warm-up drills and held weights on upcoming sessions
src/pose.js           on-device pose detection (MediaPipe) over a video
src/form-ui.js        form analysis screens: player + overlay, comparison, chart, suggestions, comments
src/plan-ui.js        training plans: workout builder, library, assigning, week calendar, workout screen
src/program.js        pure logic: exercise metadata, swaps, progression/deloads, auto-adjust, PRs, badges,
                      nutrition, injuries, concussion stages, weekly report, program generator, AI schema
src/program-ui.js     program builder (built-in + Claude), preview, assigning
src/ai.js             optional Claude integration (Anthropic SDK, structured JSON output)
src/live-ui.js        live workout mode, plate calculator, interval timer, how-to demos, swaps
src/progress-ui.js    progress charts, testing day, leaderboards, team wall, PR celebrations
src/health-ui.js      injuries, return-to-play, concussion protocol, recovery card, weekly report
src/platform.js       GPX/TCX import, per-athlete export/delete
src/screen.js         movement screen: tests, scoring, asymmetry, priorities, rescreen compare, movement prep
src/screen-demo.js    animated demos of each screen test (good form vs common fault), player dialog
src/screen-ui.js      movement screen form, results, team table, summary cards
src/calendar.js       calendar logic: events, who they're for, game-day context, attendance, month grid
src/nutrition.js      food list, meal totals, targets, water, sweat rate, photo-estimate schema
src/challenges.js     challenge logic: automatic/manual counting, leaderboards, pace, completions
src/mind.js           breathing patterns, routine, visualization, journal, streaks and trends
src/insights.js       weekly summary and the data snapshot for Claude's recap note
src/goals.js          goal catalog, targets, progress, and how each goal changes the app
src/smart.js          readiness/load "why", injury risk, voice parser, weekly adapter, partners, goals
src/smart-ui.js       why dialogs, 10-second check-in, voice log, adapt/risk/partner cards, goal picker
src/science.js        personal baselines, age bands, maturity offset, velocity profiles, GPS weeks
src/importer.js       CSV import for HRV, jumps, GPS and bar velocity
src/evidence.js       research grades and citations for exercises and scoring rules
src/sources.js        bibliography (DOI / PubMed) used by the evidence library
src/guidelines.js     audits a program against published limits
src/science-review.js review status, reference programs, data from the coach
src/warmup.js         Quick / Standard / Full warm-ups
src/camera-plus.js    3D angles, hands/feet, timing, blur, coverage, two-phone sync, baseball camera tests
src/bartrack.js       plate tracking and bar speed
src/validation.js     camera agreement with coaches and reference devices
src/trust.js          Measured / Estimated / Rule of thumb labels
src/jump.js           camera jump testing: flight time, height, contact time, RSI, slow-motion check
src/jump-ui.js        jump test dialog, jump testing card, left vs right card
src/camcheck.js       camera check before recording (framing, distance, angle, level, light, fps), in-app recorder
src/wearables.js      device sync: Devices card, merge synced days/workouts, coach card and flags
supabase/functions/wearables/  sign-in, sync and webhooks for WHOOP, Garmin, Oura, Polar (map.mjs = data mapping)
src/reliability.js    repeat-trial spread, real change vs noise (MDC), Bland-Altman agreement, check accuracy
src/asymmetry.js      limb symmetry from hops, jumps and the screen; weak-side sets in programs
src/fv.js             jump force-velocity profile (F0, V0, Pmax, deficit) for the program builder
src/rts.js            criteria-based return to sport: data checks and coach sign-offs
src/science-ui.js     normal ranges, performance data, age & growth, import, evidence library
src/live-coach.js     real-time rep counting, cues and camera setup check (engine + camera screen + in-workout set)
src/summary-ui.js     weekly summary card and recap page
src/faq.js            Help & FAQ content and search
src/faq-ui.js         Help & FAQ screen
src/staff-ui.js       staff certifications, verification, approvals queue, team policy, PINs, "Prescribed by"
src/calendar-ui.js    calendar screens, event dialog, attendance
src/wellness-ui.js    Fuel, Mind and Health screens
src/challenges-ui.js  challenge screens
src/profile-ui.js     recruiting profile (edit, preview, export)
src/app.js            UI controller: athlete + coach views, messaging, dialogs, charts
vendor/mediapipe/     MediaPipe library, WebAssembly runtime and pose model (Apache-2.0)
src/mocap-data.js     recorded motion for 21 exercise demos, from the CMU Graphics Lab Motion Capture Database
                      (mocap.cs.cmu.edu, free for any use; built by tools/mocap/build.py)
vendor/anthropic/     Anthropic TypeScript SDK browser bundle (MIT), loaded only when Claude is used
src/styles.css        design tokens, light/dark themes, responsive layout
sw.js                 offline cache
manifest.webmanifest  PWA manifest
test/*.test.js        unit tests: core, movement, programming, platform, screen, demos and the new features
tools/accuracy.js     command-line form checker accuracy report
```

## How the numbers work

- **Session load** = duration (min) × RPE (Foster's session-RPE method).
- **ACWR** = mean daily load over 7 days ÷ mean daily load over 28 days. Zones: <0.8 detraining, 0.8–1.3 sweet spot, 1.3–1.5 caution, >1.5 spike.
- **Readiness** = sleep 35%, body-map soreness 20%, stress 15%, mood 15%, load balance 15%, minus a penalty when resting HR is more than 3 bpm above your 14-day baseline. Any area marked "pain" caps readiness at 54 ("Keep it easy").

These are training guides, not medical advice.

## License
Proprietary. All rights reserved; see LICENSE. Third-party code in vendor/ keeps its own license.
