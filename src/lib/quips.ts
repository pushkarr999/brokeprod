// Jokes live in the interface only. Incident facts stay strictly sourced (spec section 4).

export const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];

export const XP_QUIPS = [
  'The pager stays quiet. For now.',
  'Production thanks you.',
  'Add this to your next performance review.',
  'No rollback required.',
  'Your on-call karma improves.',
  'Root cause: you being great.',
  'Logged, timestamped, blameless.',
  'Somewhere, a status page turns green.',
] as const;

export const LEVEL_UP_QUIPS: Record<string, string> = {
  'Junior Engineer': 'You now have commit access. Please do not push on a Friday.',
  'On-Call Engineer': 'Congratulations! Your phone now vibrates in your dreams.',
  SRE: "You've earned the right to answer every question with \"it depends\".",
  'Senior SRE': "You've seen things. Mostly DNS.",
  'Incident Commander': 'You may now say "let\'s take this offline" with full authority.',
  Principal: 'You no longer fix outages. You write the doc about them.',
};

export const QUIZ_RIGHT = ['Correct! Ship it.', 'Correct! No rollback needed.', 'Correct! The postmortem writes itself.', 'Correct! Green across the board.'] as const;
export const QUIZ_WRONG = ['Not quite. Rolling back…', "Not quite. That's a Sev 2.", 'Not quite. Blameless, though.', 'Not quite. Have you tried turning it off and on again?'] as const;

export const PREDICT_RIGHT = ['You saw it coming. Someone put you on call.', 'Called it. Your gut has excellent observability.', 'Correct. You could write this postmortem.'] as const;
export const PREDICT_WRONG = ['Plot twist.', 'Nobody expects the cascading failure.', 'Production had other plans.'] as const;

/** Severity 1-5 as plain words. */
export const SEVERITY_LABELS = ['', 'Someone noticed', 'A few angry posts', 'Status page turned red', 'Front-page news', 'History books'] as const;

/** End-of-deck lines on the interview page, by share of "got it" answers. */
export const INTERVIEW_DONE = {
  great: ['The panel would like to schedule a final round.', 'Offer letter incoming. Probably.', 'You answered like someone who has been paged at 3am.'],
  ok: ['Solid. A few more reps and you are dangerous.', 'Not bad. The interviewer nodded twice.', 'Good run. Rate, rinse, repeat.'],
  rough: ['Every great engineer bombed an interview once. Or twice.', 'That was the practice round. That is the point.', "Blameless review: you'll do better next time."],
} as const;
