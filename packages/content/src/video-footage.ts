// Pictures of the ad-style videos (2026-12-31): licensed clips and photos from the Pixabay and Coverr APIs or our
// own library and, only when switched on, drawn pictures. Anyone may be in real footage that fits the line
// (operator decision); children and brands may not. Pure: allowed addresses, what a scene looks for, whether it fits.
import { z } from "zod";

const parse = (value: string) => {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !u.username && !u.password && !u.port ? u : null;
  } catch {
    return null;
  }
};
/** The only hosts a clip is downloaded from. */
export const isStockVideoUrl = (value: string) => {
  const u = parse(value);
  return (u?.hostname === "cdn.coverr.co" && /^\/videos\/[A-Za-z0-9._-]+\/\d+p\.mp4$/.test(u.pathname)) || (u?.hostname === "cdn.pixabay.com" && /^\/video\/[A-Za-z0-9/_-]+\.mp4$/.test(u.pathname));
};
/** Pixabay asks for no credit; the page is kept so a person can look a clip up. */
export const isPixabayPageUrl = (value: string) => {
  const u = parse(value);
  return u?.hostname === "pixabay.com" && /^\/videos\/[A-Za-z0-9_-]+\/?$/.test(u.pathname);
};
/** One name per clip, wherever it came from: the same clip can be found online and sit in our library too. */
export const footageKey = (page: string) => {
  const id = /^https:\/\/(?:www\.)?pixabay\.com\/(?:[a-z]{2}\/)?videos\/(?:[^/?#]*-)?(\d+)\/?(?:[?#].*)?$/.exec(page)?.[1];
  return id ? `pixabay:${id}` : page.replace(/^https:\/\/www\./, "https://").replace(/\/?(?:[?#].*)?$/, "");
};
/** A Coverr clip's own page: the credit link on /v. */
export const isStockPageUrl = (value: string) => {
  const u = parse(value);
  return u?.hostname === "coverr.co" && /^\/videos\/[A-Za-z0-9._-]+$/.test(u.pathname);
};
/** A Pixabay photo: its addresses work for 24 hours only, so the file is copied to R2 for the one video. */
export const isPixabayPhotoUrl = (value: string) => {
  const u = parse(value);
  return u?.hostname === "pixabay.com" && /^\/get\/[A-Za-z0-9_-]+\.(?:jpg|jpeg|png)$/.test(u.pathname);
};
export const isPixabayPhotoPageUrl = (value: string) => {
  const u = parse(value);
  return u?.hostname === "pixabay.com" && /^\/photos\/[A-Za-z0-9_%-]+\/?$/.test(u.pathname);
};
/** Preview pictures, read in memory to check what a clip shows. */
export const isStockPictureUrl = (value: string) => {
  const u = parse(value);
  return isPixabayPhotoUrl(value) || (u?.hostname === "cdn.coverr.co" && /^\/videos\/[A-Za-z0-9._-]+\/thumbnail$/.test(u.pathname)) || (u?.hostname === "cdn.pixabay.com" && /^\/video\/[A-Za-z0-9/_-]+\.jpg$/.test(u.pathname));
};

/** What one scene looks for. */
export const AdShotSchema = z.strictObject({
  /** English searches, the most exact first. */
  queries: z.array(z.string().trim().min(3).max(60)).min(1).max(3),
  /** What must be seen: each entry is one thing, "/" between words that mean the same ("table/counter/desk"). */
  show: z.array(z.string().trim().min(2).max(60)).min(1).max(3),
  /** One English sentence that describes the scene as a photo of things only: drawn when no clip fits. */
  picture: z.string().trim().min(20).max(260),
});
export type AdShot = z.infer<typeof AdShotSchema>;

/** The clip chosen for a scene. Only its address is kept: the file is downloaded for one render. */
export const FootageSchema = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
  link: z.string().refine(isStockVideoUrl, { message: "clips come from the Coverr and Pixabay CDNs only" }).optional(),
  /** A clip of our own library, in the private R2 bucket. */
  file: z.string().regex(/^library\/\d{1,6}\.mp4$/).optional(),
  page: z.string().refine((p) => parse(p) !== null, { message: "not an https page" }),
  title: z.string().max(100),
  startSec: z.number().min(0).max(600),
}).refine((f) => (f.link === undefined) !== (f.file === undefined) && (f.file !== undefined || isStockPageUrl(f.page) || isPixabayPageUrl(f.page)), { message: "a clip has either a stock link or a library file" });
export type Footage = z.infer<typeof FootageSchema>;

/** A clip that is really in the finished video: linked on /v and credited in the posts (Coverr's free terms). */
export const FootageCreditSchema = z.strictObject({ page: z.string().refine(isStockPageUrl, { message: "not a Coverr video page" }), title: z.string().max(100) });

/** A clip as the stock library describes it. */
export interface StockClip {
  id: string;
  page: string;
  title: string;
  /** The library's own description and tags. */
  about: string;
  durationSec: number;
  link: string;
  /** A preview picture. */
  picture: string;
  /** A real photo (`link` is the picture): it moves slowly on screen, where no clip fits. */
  photo?: true;
}

/** People and things that must not be in an ad's footage. */
const UNSUITABLE =
  /\b(child\w*|daughters?|sons?|(?:grand|step)(?:child\w*|kids?|sons?|daughters?)|famil(?:y|ies)|school(?:girls?|boys?|kids?)|preschool\w*|students?|nudity|swimsuits?|swimwear|bras?|panties|bare[- ]?chest\w*|tequila|gin|brandy|syringes?|kids?|bab(?:y|ies)|toddlers?|infants?|newborns?|teen\w*|boys?|girls?|logos?|brand(?:s|ed)?|celebrit\w*|nude|naked|topless|shirtless|underwear|lingerie|bikini|sexy|kiss\w*|blood\w*|wound\w*|injur\w*|weapons?|guns?|cigarettes?|smoking|smokers?|vaping|alcohol\w*|beers?|wines?|liquor|cocktails?|(?<!\b(?:fabric|sweater|lint|fuzz|knit|wool) )pills?|medicines?|medication|doctors?|nurses?|hospital|surg\w*|green screens?|chroma|whisk(?:e)?y|vodka|champagne|rum|soju|sake|cigars?|tobacco|vapes?|(?:tiny|little|small|young) (?:\w+ )?(?:hands?|fingers?|feet)|young (?:person|people|ones?)|youngsters?|(?:school)?pupils?|schoolchild\w*|pregnan\w*|coca[- ]?cola|coke|pepsi|starbucks|mcdonald'?s|nike|adidas|samsung|iphones?|ipads?|macbooks?|imacs?|sony|lego|disney|ikea|tefal|nutella|nescafe|nespresso|heineken|toyota|honda|hyundai|kia|bmw|mercedes|benz|audi|volkswagen|nissan|chevrolet|tesla|lexus|bentley|porsche|volvo|ferrari|lamborghini|jeep)\b/i;

/** "wiping" / "wipes" / "wipe" → "wip": enough to compare plain English words. */
const stem = (w: string) => {
  const s = w.toLowerCase().replace(/^(counter|table|desk)tops?$/, "$1").replace(/(ing|ed|es|s|e)$/, "");
  return (s.length >= 3 ? s : w.toLowerCase()).replace(/([^aeiou])\1$/, "$1");
};
const stems = (text: string) => new Set((text.match(/[a-z]+/gi) ?? []).map(stem));

/** A vision model likes to add "There are no children or logos": what is said to be absent is not seen. */
const CLAUSE = "(?:an?|the|one|two|some|there|just|only|but|while|with)\\b";
/** "no" up to the end of its clause, with a bare list after it ("no people, hands or logos"). */
const ABSENT = new RegExp(
  `\\b(?:no|not|without|nor|neither|absen\\w+)\\b(?:(?!,|\\s+(?:although|however|and\\s+${CLAUSE}|but\\b|while\\b|with\\b))[^.;!?])*(?:,\\s*(?:(?:or|and|nor)\\s+)?(?!${CLAUSE})[a-z-]+(?:\\s+(?!or\\b|and\\b)[a-z-]+)?(?:\\s+(?:or|and|nor)\\s+(?!${CLAUSE})[a-z-]+)?(?:\\s+(?:visible|seen|shown|present|in view|at all))?(?=\\s*(?:[,.;!?]|$)))*`,
  "gi",
);
/** What is absent ends with its line, and never reaches into the "Logo:" answer. */
const present = (text: string) => text.split(/[\r\n]+|(?=\blogos?\s*:)/i).map((line) => line.replace(ABSENT, " ")).join("\n");

/** The vision model's answer has a "Logo:" line: a name there refuses the clip, a bare "none" does not. */
const NO_LOGO = /\blogos?\s*:\s*["']?(?:none|n\/a|nothing|unbranded|no(?: (?:visible|readable|brand|name|logo|text|or)s?)*)(?: (?:is|are))?(?: (?:visible|seen|shown|present))?["']?(?: ?\(no(?: (?:visible|readable|brand|name|logo|text|or)s?)+\))?(?=\s*(?:[.;\r\n]|$))/gi;
/** Without that line the model did not say whether a brand is in the picture (a cut-off answer, for one). */
export const answersLogo = (seen: string) => /\blogos?\s*:/i.test(seen.replace(/\*/g, ""));

/**
 * A tag, label or printed words in the vision model's description (2027-01-01): it saw "a white tag with
 * illegible text" in a sweater and still answered "Logo: none". Asked directly it denies the tag, so its own
 * description decides. The lettering on a keyboard is no brand.
 */
const LETTERING =
  /\b(?:tags?|labels?|labell?ed|lettering|letters|texts?|inscriptions?|wording|stickers?|slogans?|nameplates?|signage|signboards?|billboards?|signs?|the words?|(?:black|white|red|blue|gold|printed|illegible|small) writing|that (?:says|reads)|reads)\b/i;
const NOT_LETTERING = /\bkey(?:s|board|boards|pad|pads)?\b[^.,;\r\n]*?\b(?:with|has|have|in|and) (?:[a-z]+ ){0,2}(?:lettering|letters|text)\b|\b(?:blank|plain|empty) (?:[a-z]+ )?(?:labels?|tags?|signs?|stickers?)\b|\bfree of [a-z]+(?: or [a-z]+)?\b|\bsigns? of\b/gi;
export const showsLettering = (seen: string) => LETTERING.test(present(seen.replace(/\*/g, "").replace(NO_LOGO, " ")).replace(NOT_LETTERING, " "));

/** "A man without a shirt": what is missing is the point, so this is read before absences are dropped. */
const UNDRESSED = /\b(?:without|no|not wearing)(?: (?:an?|any|his|her|their))? (?:shirts?|tops?|clothes|clothing)\b/i;
export const isUnsuitable = (text: string) => UNDRESSED.test(text) || UNSUITABLE.test(present(text.replace(/\*/g, "").replace(NO_LOGO, " ")).replace(NOT_PEOPLE, " "));

const PEOPLE =
  /\b(persons?|people|humans?|someone|somebody|m[ae]n|wom[ae]n|males?|females?|guys?|lad(?:y|ies)|gentlem[ae]n|boys?|girls?|child(?:ren)?|kids?|toddlers?|bab(?:y|ies)|infants?|teen\w*|adults?|couples?|famil(?:y|ies)|friends?|mothers?|fathers?|moms?|dads?|parents?|daughters?|sons?|grand(?:ma|pa|mother|father)s?|individuals?|figures?|(?:a|the|line|home) cooks?|cooks?(?= (?:is|are|in|at|with|who)\b)|chefs?|baristas?|bakers?|waiters?|waitress\w*|workers?|assistants?|attendants?|housewi\w*|he|she|his|her|him|faces?|hands?|fingers?|arms?|palms?|foot|feet|barefoot|heads?|hair|shoulders?|necks?|chest(?! (?:of|freezer))|bell(?:y|ies)|backs? turned|bod(?:y|ies)|legs?|knees?|silhouettes?|maids?|cleaners?|customers?|shoppers?|students?|pupils?|bartenders?|farmers?|travell?ers?|tourists?|passengers?|drivers?|motorists?|mechanics?|torsos?|laps?|skin|wrists?|elbows?|toes?|thighs?|ankles?|waists?|selfies?|crowds?)\b/i;
/** Things whose names only sound like people. */
const NOT_PEOPLE = /\bhand[ -]?(?:towels?|soaps?|mixers?|blenders?|wash|sanitizers?|made)\b|\bhand-held\b|\b(?:left|right)[ -]hand (?:side|corner)\b|\b(?:shower|sprinkler|print|mop|brush|nail|cabbage|lettuce|garlic|broccoli|faucet)[ -]?heads?\b|\bheads? of (?:garlic|cabbage|lettuce|broccoli)\b|\b(?:table|chair|desk|stool|sofa|bed|wooden|metal|chicken|turkey|lamb)(?:'s)? legs?\b|\b(?:spray|vacuum|window|glass|steam|toilet|floor|carpet|robot(?:ic)?|surface|kitchen|bathroom|oven|drain|pipe|purpose|air)[ -]cleaners?\b|\b(?:pet|dog|cat|animal)(?:'s)? hair\b|\bhair ?(?:dryers?|brush(?:es)?)\b|\bbod(?:y|ies) of water\b|\bbottle'?s? necks?\b|\b(?:potato|onion|fruit|banana|orange|lemon|tomato|garlic|apple)(?:'s)? skin\b|\b(?:fuzzy|fruit) skin\b|\bskin ?(?:care|creams?|lotions?)\b|\bwaist[ -]high\b|\btoe socks?\b|\b(?:wiper|swing|lamp|faucet|sofa|chair)(?:'s)? arms?\b|\b(?:car|vehicle|truck|van|bottle|kettle)(?:'s)? bod(?:y|ies)\b|\b(?:driver|passenger)(?:'?s'?)? (?:side|seat|door|window)s?\b|\bhead ?lights?\b|\bheads?-up display\b|\bskin of (?:ice|frost)\b|\bfamily (?:car|van|home|house|room)s?\b|\b(?:sweater|sleeve|jacket|knit|pipe)(?:'s)? elbows?\b|\belbows? of (?:an? )?(?:[a-z]+ )?(?:sweater|sleeve|jacket|cardigan)\b/gi;
/** Someone, or a part of someone, is named in the text. */
export const hasPeople = (text: string) => PEOPLE.test(present(text).replace(NOT_PEOPLE, " "));
/** How many of the things a scene needs are named in the text. */
export function shownIn(shot: AdShot, text: string): number {
  const seen = stems(present(text));
  // A phrase counts when all of its words are there.
  return shot.show.filter((thing) => thing.split("/").some((option) => [...stems(option)].length > 0 && [...stems(option)].every((w) => seen.has(w)))).length;
}

/** Everything the scene needs is there, and nothing that must not be. */
export const footageFits = (shot: AdShot, text: string) => !isUnsuitable(text) && shownIn(shot, text) === shot.show.length;

const PICTURE_RULES =
  "Vertical documentary photograph in a modern Korean apartment home, natural window light, realistic textures, shallow depth of field, 35mm photo. The scene is empty of people: nobody, no hands, no body parts. Every object is plain, generic and unbranded. No text, no letters, no logos, no labels, no price tags.";
/** What the image model is asked for. The sentence has passed the script checks. */
export const scenePicturePrompt = (shot: Pick<AdShot, "picture">) => `${shot.picture.replace(/[.\s]*$/, "")}. ${PICTURE_RULES}`;
/** A capital inside a sentence is a name ("a Mona Lisa paper towel", "an LG washer"). */
export const hasName = (sentence: string) => {
  // Everyday abbreviations are not names.
  const [first = "", ...rest] = sentence.replace(/\b(?:SUV|USB|LED|HDMI|TV|PC|DIY|PVC)(?=s?\b)(?:-C\b)?/g, (w) => w.toLowerCase()).trim().split(/\s+/);
  return /[A-Z].*[A-Z]/.test(first) || rest.some((w) => /^[^a-z]*[A-Z]/.test(w));
};
/** Only prompts made by scenePicturePrompt, never with a person or a name in them, reach the model. */
export const isScenePicturePrompt = (prompt: string) => {
  const at = prompt.indexOf(` ${PICTURE_RULES}`);
  const sentence = prompt.slice(0, Math.max(0, at));
  return at > 0 && at + PICTURE_RULES.length + 1 === prompt.length && !hasPeople(sentence) && !isUnsuitable(sentence) && !hasName(sentence);
};
