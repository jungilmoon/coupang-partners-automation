// Stock footage: allowed addresses and whether a clip shows what a scene needs (pure).
import { describe, expect, it } from "vitest";
import { adClipConfig } from "./video-clip-config";
import { answersLogo, footageFits, hasName, hasPeople, isPixabayPhotoPageUrl, isPixabayPhotoUrl, isScenePicturePrompt, isStockPageUrl, isStockPictureUrl, isStockVideoUrl, isUnsuitable, scenePicturePrompt, showsLettering, shownIn } from "./video-footage";

describe("stock addresses", () => {
  it("clips, pages and pictures come from Coverr over https only", () => {
    expect(isStockVideoUrl("https://cdn.coverr.co/videos/coverr-kitchen-sink-2572/1080p.mp4")).toBe(true);
    for (const bad of ["http://cdn.coverr.co/videos/a/1080p.mp4", "https://cdn.coverr.co.evil.com/videos/a/1080p.mp4", "https://u:p@cdn.coverr.co/videos/a/1080p.mp4", "https://cdn.coverr.co/a.exe", "https://example.com/videos/a/1080p.mp4", "x"]) expect(isStockVideoUrl(bad)).toBe(false);
    expect(isStockPageUrl("https://coverr.co/videos/kitchen-sink-udn3bfo8a4")).toBe(true);
    expect(isStockPageUrl("https://coverr.co/pricing")).toBe(false);
    expect(isStockPictureUrl("https://cdn.coverr.co/videos/coverr-a-1/thumbnail?width=640")).toBe(true);
    expect(isStockPictureUrl("https://127.0.0.1/videos/a/thumbnail")).toBe(false);
  });
});

describe("children and undress in other words", () => {
  it.each(["A mother and her daughter wipe a table. Logo: none", "A father and son in a car", "A schoolgirl at a desk", "grandchildren", "mother, daughter, family, home", "A woman in a swimsuit", "A woman wearing a bra", "nudity", "A man without a shirt", "A man with no shirt on"])("refuses %s", (t) => expect(isUnsuitable(t)).toBe(true));
  it("adults and family rooms are fine", () => expect(["A woman drives a family car", "A man wipes the family room table", "A couple at a table with no children", "A shirt on a table without a stain"].filter(isUnsuitable)).toEqual([]));
});

describe("photo addresses", () => {
  it("photos come from Pixabay only", () => {
    expect(isPixabayPhotoUrl("https://pixabay.com/get/g0a1b2_1280.jpg")).toBe(true);
    expect(isPixabayPhotoPageUrl("https://pixabay.com/photos/car-windshield-ice-1836574/")).toBe(true);
    expect(["https://pixabay.com.evil.kr/get/a.jpg", "http://pixabay.com/get/a.jpg", "https://pixabay.com/get/../a.jpg", "https://images.pexels.com/a.jpg"].some(isPixabayPhotoUrl)).toBe(false);
    expect(isPixabayPhotoPageUrl("https://pixabay.com/videos/a-1/")).toBe(false);
  });
});

describe("what a picture shows", () => {
  const picture = "A brown spill on a wooden kitchen table";
  const shot = { queries: ["kitchen table"], show: ["table/counter/desk", "spill/stain"], picture };
  it("needs everything the scene asks for, whatever the word form", () => {
    expect(footageFits(shot, "Stains on the wooden tables")).toBe(true);
    expect(footageFits(shot, "a spill on a white countertop")).toBe(true);
    expect(shownIn(shot, "A cup on a table")).toBe(1);
    expect(footageFits(shot, "A cup on a table")).toBe(false);
  });
  it("a phrase needs all of its words", () => {
    const towel = { queries: ["x"], show: ["paper towel"], picture };
    expect(footageFits(towel, "a sheet of paper")).toBe(false);
    expect(footageFits(towel, "rolls of paper towels")).toBe(true);
  });
  it.each(["a spill on a table next to a beer", "logo on a stained table", "pills and a stain on a desk"])("refuses %s", (t) => expect(footageFits(shot, t)).toBe(false));
  it("anyone may be in real footage, but no child", () => {
    for (const t of ["A woman wipes a stained table", "Two people at a stained table", "A man's hand near a spill on a table"]) expect(footageFits(shot, t)).toBe(true);
    expect(footageFits(shot, "A child at a stained table")).toBe(false);
  });
  it("what is said to be absent does not count, and a hand towel is not a hand", () => {
    expect(footageFits(shot, "A spill on a table. There are no people, hands or logos visible.")).toBe(true);
    expect(footageFits(shot, "A spill, without a table in view.")).toBe(false);
    expect(footageFits(shot, "No people are seen. A child's toy is on the stained table.")).toBe(false);
    expect(hasPeople("a hand towel on the left-hand side of the sink")).toBe(false);
  });
  it.each(["There is no text on the bottle, and a child sits at the table.", "The left hand is wiping a table.", "One hand held above the sink.", "A foot in a slipper.", "No logo is seen but a man stands there.", "No logos are visible, a child sits at the table.", "There is no text, just a woman wiping the table."])("a person is noticed: %s", (t) => expect(hasPeople(t)).toBe(true));
  it("a drawn picture has nobody in it, and things are not people", () => {
    const seen = ["Only hands and legs are visible, sitting on a sofa.", "Only hands are in it. The head and upper body lean over the table.", "A cleaner wiping a table.", "A maid with gloves.", "A driver scraping ice.", "A customer pays.", "A silhouette near a window.", "A cook stirs vegetables in a pan."];
    expect(seen.filter((t) => !hasPeople(t))).toEqual([]);
    const things = ["The wooden table legs.", "A spray cleaner and a shower head.", "Heads of garlic on a board.", "Cat hair on a sofa.", "A cooktop with a pan.", "Wiper arms frozen to a windshield.", "A car's body covered in frost.", "Frost on the head lights of a car.", "A thin skin of ice on glass.", "Frost on the driver's side window.", "A large family car in frost.", "Lint on the elbow of a grey sweater."];
    expect(things.filter(hasPeople)).toEqual([]);
  });
  it("refuses children's hands, brands and drinks by name", () => {
    const bad = ["Tiny hands playing with dough", "Little hands wash a cup", "A pupil's hand draws", "Logo: Mona Lisa. A table.", "The bottle says Coca-Cola.", "Hands typing on a Samsung laptop", "A glass of whiskey"];
    expect(bad.filter((t) => !isUnsuitable(t))).toEqual([]);
    expect(isUnsuitable("Empty. Logo: none. A wooden table in a kitchen.")).toBe(false);
  });
  it("a no in one line does not hide the next line or the logo answer", () => {
    const bad = ["Only hands, no face visible\n\nLogo: Bounty\n\nA kitchen table.", "Empty, no people\nLogo: Dawn\nA sink with a bottle.", "Empty, no people\nA child sits at the table. Logo: none.", "Empty, no people Logo: Dawn", "Logo: None, but the bottle reads Dawn.", "Logo: No name brand Dawn", "Logo: none (Dawn)", "**Logo:** Dawn", "Small hands hold a cloth. Logo: none", "A young person's hands. Logo: none"];
    expect(bad.filter((t) => !isUnsuitable(t))).toEqual([]);
    const fine = ["Only hands, no face visible\n\nLogo: none\n\nA kitchen table.", "Empty.\n**Logo:** none\nA sink.", "Empty. Logo: None visible. A sink.", "Empty. Logo: No logo visible. A sink.", "Empty. Logo: No brand name visible.", "Empty. Logo: none (no visible brand). A sink.", "Empty. Logo: None are visible.", "Empty. Logo: none. A small hand towel on a waist-high counter."];
    expect(fine.filter(isUnsuitable)).toEqual([]);
    expect(["A lap with a blanket", "Bare skin and a wrist", "Toes on a rug"].filter((t) => !hasPeople(t))).toEqual([]);
    expect(["A potato skin on a board."].filter(hasPeople)).toEqual([]);
    expect(answersLogo("Only hands wipe a table with a Bounty paper towel.")).toBe(false);
  });
  it("what is said to be missing is not seen, also as a list", () => expect(["An empty table. There are no people, hands or logos.", "A sink, no people, no hands.", "A bare desk without anyone or any child."].map(hasPeople)).toEqual([false, false, false]));
  it("an everyday abbreviation is not a name, a maker is", () => {
    expect(["A cover on the windshield of a large SUV.", "A USB-C plug on a desk", "LED light on a shelf"].filter(hasName)).toEqual([]);
    expect(["A cover on an LG washer", "A Hyundai SUV in frost", "Two SUVs by a Samsung TV"].filter((t) => !hasName(t))).toEqual([]);
  });
});

describe("drawn scenes", () => {
  const picture = "A brown spill on a wooden kitchen table";
  it("the prompt always forbids people, text and logos, and nothing else reaches the model", () => {
    const p = scenePicturePrompt({ picture: `${picture}.` });
    expect(p).toMatch(/^A brown spill on a wooden kitchen table\. .*no hands.*No text/);
    expect(isScenePicturePrompt(p)).toBe(true);
    for (const bad of [picture, `${p} Add a woman`, scenePicturePrompt({ picture: "A woman wiping a wooden kitchen table" }), scenePicturePrompt({ picture: "A Samsung washer in a small bathroom" }), scenePicturePrompt({ picture: "A Mona Lisa paper towel roll on a table" }), scenePicturePrompt({ picture: "A beer bottle on a wooden kitchen table" })]) expect(isScenePicturePrompt(bad)).toBe(false);
  });
});

describe("adClipConfig (plan B)", () => {
  it("is on only with a known provider and its own key", () => {
    expect(adClipConfig({ AD_CLIP_PROVIDER: "gemini-omni", AD_CLIP_API_KEY: " k " })).toEqual({ provider: "gemini-omni", key: "k" });
    for (const env of [{}, { GEMINI_API_KEY: "k" }, { AD_CLIP_PROVIDER: "gemini-omni", GEMINI_API_KEY: "k" }, { AD_CLIP_API_KEY: "k" }, { AD_CLIP_PROVIDER: "toString", AD_CLIP_API_KEY: "k" }]) expect(adClipConfig(env)).toBeNull();
  });
});

describe("showsLettering", () => {
  it("refuses a tag, label or printed words, also when the model could not read them (2027-01-01)", () => {
    for (const seen of [
      "A folded, striped knit sweater with a white tag on the inside of the neckline. The tag has illegible black text.\nLogo: none.",
      'A box of pencils and a small bag labeled "TOOL KIT".\nLogo: none',
      "A mug that says hello on a table. Logo: none",
      "The keyboard features black keys with white lettering, and a bag has a label. Logo: none",
      "A box with the word SALE on it. Logo: none",
      "A white box with black writing on it. Logo: none",
      "A shirt with printed letters. Logo: none",
      "A sign above a door. Logo: none",
      "Keys lie next to a box with a white label. Logo: none",
      "A keyboard with a brand label. Logo: none",
    ])
      expect(showsLettering(seen), seen).toBe(true);
  });

  it("keeps plain pictures, keyboards and what is said to be absent", () => {
    for (const seen of [
      "Empty. Logo: none. A cream-colored knitted sweater with a thick, textured yarn on a wooden surface.",
      "The laptop is open. The keyboard features black keys with white lettering.\nLogo: none.",
      "A bottle without labels or visible text on a table. Logo: none",
      "A jar with a blank label, free of stickers, and no signs of wear. Logo: none",
      "A window with signs of frost. Logo: none",
      "Only hands hold a pen and are writing in a notebook. Logo: no visible text",
    ])
      expect(showsLettering(seen), seen).toBe(false);
  });
});
