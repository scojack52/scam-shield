/**
 * Lines the caller hears at the moments that matter legally or for safety.
 * These are fixed so the model cannot improvise a disclosure or a closing.
 */

export const DISCLOSURE =
  "Hello. I'm an AI assistant screening this call for the person you're trying to reach. " +
  "The call is transcribed, and a short summary is shared with their caregiver. " +
  "Please don't share passwords, codes, or payment details. Who is calling, and what is this about?";

export const FOLLOW_UP = "Thank you. What is this call about?";

export const SECRET_INTERRUPT =
  "Please don't read out codes, account numbers, or payment details. I can't take those, and I won't repeat them.";

export const SCAM_CLOSE =
  "I'm not able to connect this call. If someone is in immediate danger, please contact local emergency services. Goodbye.";

export const LEGIT_CHOICE = "Thank you. I can connect you now, or I can take a message. Which would you like?";

export const CHOICE_RETRY = "Please say connect me, or say leave a message.";

export const MESSAGE_PROMPT =
  "I can't connect this call directly. I can take a short message and pass it along. What should I tell them?";

export const MESSAGE_OFFER = "What message should I pass along?";

export const MESSAGE_THANKS = "Thank you. I'll pass that message along. Goodbye.";

export const CONNECT_LINE = "Thank you. I'm connecting you now.";

export const HANGUP_LINE = "Goodbye.";

export const MISHEARD = "I didn't catch that. Who is calling, and what is this about?";

/** How many caller utterances we accept before classifying, even if the screener wants more. */
export const MAX_CALLER_TURNS = 4;
