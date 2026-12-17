// Task icons: original line pictograms in a scavenged, hand-built style.
// Each is drawn on a 24×24 grid with strokes only, so it takes the region color.
// iconFor() picks one from the title; an item's own `icon` wins.

export const ICONS = {
  quest:   ['Quest flag', '<path d="M6 21V4"/><path d="M6 4h11l-2.5 3.5L17 11H6"/>'],
  side:    ['Compass', '<circle cx="12" cy="12" r="8.5"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>'],
  remind:  ['Bell', '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>'],
  event:   ['Calendar', '<rect x="4" y="5.5" width="16" height="14" rx="1.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>'],
  wrench:  ['Wrench', '<path d="M14.5 5.5a4 4 0 0 0 5 5L11 19a2.1 2.1 0 0 1-3-3l8.5-8.5"/><path d="M14.5 5.5l2.5 2.5"/>'],
  canteen: ['Canteen', '<path d="M10 3.5h4v2.5h-4z"/><rect x="5.5" y="6" width="13" height="14.5" rx="5"/><path d="M8.5 13h7"/>'],
  medkit:  ['Med kit', '<rect x="3.5" y="7" width="17" height="12.5" rx="1.5"/><path d="M9 7V4.5h6V7M12 10v6M9 13h6"/>'],
  weight:  ['Dumbbell', '<path d="M4 9.5v5M7 7.5v9M17 7.5v9M20 9.5v5M7 12h10"/>'],
  book:    ['Book', '<path d="M4 5.5c3-1 5.5-1 8 1 2.5-2 5-2 8-1v13c-3-1-5.5-1-8 1-2.5-2-5-2-8-1z"/><path d="M12 6.5v13"/>'],
  chalk:   ['Chalkboard', '<rect x="3.5" y="4.5" width="17" height="11.5" rx="1"/><path d="M8 20l2-4M16 20l-2-4M7 9h6M7 12h3"/>'],
  pencil:  ['Grading pencil', '<path d="M4 20l1-4.5L15.5 5a2.1 2.1 0 0 1 3 3L8 18.5z"/><path d="M13.5 7l3 3"/>'],
  mail:    ['Letter', '<rect x="3.5" y="6" width="17" height="12.5" rx="1"/><path d="M4 7l8 6.5L20 7"/>'],
  phone:   ['Handset', '<path d="M6 3.5h3l1.5 4.5-2 1.5a11 11 0 0 0 6 6l1.5-2 4.5 1.5v3a2 2 0 0 1-2 2A16 16 0 0 1 4 5.5a2 2 0 0 1 2-2z"/>'],
  crate:   ['Supply crate', '<path d="M3.5 8.5L12 4l8.5 4.5v8L12 21l-8.5-4.5z"/><path d="M3.5 8.5L12 13l8.5-4.5M12 13v8"/>'],
  coin:    ['Scrip token', '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="5"/><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2"/>'],
  shack:   ['Shack', '<path d="M3.5 11L12 4l8.5 7"/><path d="M5.5 9.5V20h13V9.5"/><path d="M10 20v-5.5h4V20"/>'],
  crew:    ['Crew', '<circle cx="9" cy="8" r="3"/><path d="M3.5 19.5c0-3.5 2.5-5.5 5.5-5.5s5.5 2 5.5 5.5"/><circle cx="17" cy="9" r="2.3"/><path d="M16 14c2.8.2 4.5 2 4.5 5"/>'],
  ration:  ['Rations', '<path d="M7 3.5v7M5 3.5v4a2 2 0 0 0 4 0v-4M7 10.5V20.5"/><path d="M16.5 20.5V3.5c-2 0-3.5 2.5-3.5 6s1.5 4 3.5 4"/>'],
  rover:   ['Rover', '<path d="M3.5 15.5V12l2.5-5h9l3 5h2.5v3.5"/><circle cx="7.5" cy="16.5" r="2"/><circle cx="16.5" cy="16.5" r="2"/><path d="M9.5 16.5h5M3.5 12h17"/>'],
  radio:   ['Radio tower', '<path d="M12 9.5L8 20.5M12 9.5l4 11M9.5 16h5"/><circle cx="12" cy="7.5" r="1.8"/><path d="M8 4a6 6 0 0 0 0 7M16 4a6 6 0 0 1 0 7"/>'],
  bin:     ['Scrap bin', '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13.5h9l1-13.5M10 10.5v7M14 10.5v7"/>'],
  sprout:  ['Sprout', '<path d="M12 21v-9"/><path d="M12 12c0-4 3-6.5 7-6.5 0 4-3 6.5-7 6.5zM12 14.5C12 11.5 9.5 9.5 5 9.5c0 3 2.5 5 7 5z"/>'],
  moon:    ['Moon', '<path d="M19 14.5A7.5 7.5 0 1 1 9.5 5a6 6 0 0 0 9.5 9.5z"/>'],
  gift:    ['Gift', '<rect x="4" y="9" width="16" height="11.5" rx="1"/><path d="M3 9h18M12 9v11.5M12 9c-2-4-6-4-6-1.5S10 9 12 9c2 0 6 1 6-1.5S14 5 12 9"/>'],
  star:    ['Star', '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z"/>'],
};

const RULES = [
  ['chalk', /\b(teach|teaching|lesson|lessons|class|classes|period|lecture|syllabus|unit plan|curriculum|sub plans?)\b/],
  ['pencil', /\b(grade|grading|graded|essays?|papers|quiz|quizzes|rubric|exam|exams|tests?|homework|assignments?)\b/],
  ['medkit', /\b(dentist|doctor|dr\.?|meds|medicine|pharmacy|prescription|therapy|therapist|clinic|check-?up|vet|physio)\b/],
  ['weight', /\b(gym|workout|work out|lift|lifting|run|running|jog|yoga|stretch|swim|bike ride|training|exercise|walk)\b/],
  ['canteen', /\b(water|drink|hydrate|canteen)\b/],
  ['wrench', /\b(fix|repair|install|assemble|build|replace|oil change|plumber|tune)\b/],
  ['book', /\b(read|reading|book|study|studying|learn|course|journal|research)\b/],
  ['mail', /\b(email|e-mail|mail|letter|inbox|send|reply|write to)\b/],
  ['phone', /\b(call|phone|ring|text|facetime|voicemail)\b/],
  ['ration', /\b(dinner|lunch|breakfast|brunch|cook|meal|eat|coffee|drinks)\b/],
  ['crate', /\b(groceries|grocery|buy|pick up|order|shopping|store|supplies|package|amazon|return)\b/],
  ['coin', /\b(pay|bill|bills|rent|mortgage|invoice|bank|budget|taxes|insurance|expense|money|deposit)\b/],
  ['bin', /\b(trash|garbage|recycling|bins?|declutter|dump)\b/],
  ['shack', /\b(clean|laundry|dishes|vacuum|house|yard|lawn|garage|chores?|tidy)\b/],
  ['rover', /\b(drive|car|commute|flight|fly|trip|travel|airport|gas)\b/],
  ['radio', /\b(meeting|mtg|standup|stand-up|call with|sync|conference|presentation|webinar)\b/],
  ['sprout', /\b(plants?|garden|seeds?|mow|weed|meditate)\b/],
  ['moon', /\b(sleep|bed|bedtime|nap|wind down)\b/],
  ['gift', /\b(birthday|gift|present|anniversary|party|wedding)\b/],
  ['crew', /\b(mom|dad|family|friends?|kids?|sister|brother|grandma|grandpa|date night|parents?)\b/],
];

export function iconFor(it) {
  if (it.icon && ICONS[it.icon]) return it.icon;
  const t = (it.title || '').toLowerCase();
  for (const [name, re] of RULES) if (re.test(t)) return name;
  return { main: 'quest', side: 'side', reminder: 'remind', event: 'event' }[it.type] || 'star';
}

export const iconSvg = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${(ICONS[name] || ICONS.star)[1]}</svg>`;
