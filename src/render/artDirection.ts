import { fenceWebText, UNTRUSTED_RULE } from "../llm/untrusted.js";

/**
 * The cover's fixed art direction — the publication's visual identity, unchanged issue to issue:
 * 1. One image, one metaphor: a gentle commentary on the moment, not a diagrammatic collage of content
 * 2. A few large flat color shapes, like a silkscreened poster: no outlines, fine linework or small detail
 * 3. A fixed, limited palette of muted print colors, used as large areas
 * 4. Generous negative space; top 18% of the frame kept clean for the masthead
 * 5. An intimate urban moment: simplified figures, solitary but not sad, with a touch of wit
 * 6. Never any text within the image
 *
 * Two rules for editing it:
 * - Describe the look, never name a magazine or an artist. The image model has drawn a real magazine's
 *   masthead onto a cover because the spec named it, and its safety filter rejects prompts with real names.
 * - Say what to leave out, not only what to draw. Newer image models fill any freedom with realistic detail.
 */
export const ART_DIRECTION_EN = `DRAWING STYLE, takes priority over everything above: a bold mid-century flat poster, silkscreen printed.
Build the whole picture from a few large, simple, flat shapes of solid color with clean edges. Color contrast separates the shapes, not outlines; a handful of thick ink strokes may mark a fold or a panel.
No fine linework, no hatching, no small decorative detail. Never draw bricks, leaves, windows, floorboards or fabric one by one: suggest them with three or four simple marks and leave the rest of the surface bare.
Figures are simplified: clothing is one solid shape, the face is plain, hands and shoes are simple shapes.
Light and shadow are flat shapes of color with hard edges. Very light, even paper grain, no speckles or mottling. No gradients, no glow, no 3D, no photorealism, no aged or stained paper.
PALETTE, only these muted print colors, in large areas: dark green-teal #1B4145 (leans green, never bright blue), ink #1A1C1A, brick red #A04A2E, mustard #D09A3E, cream #F2DDB4, ochre brown #6E5632.
COMPOSITION: one setting seen simply, asymmetric, with at least half of the frame plain and empty. The background (sky, wall or ceiling) runs to the top edge as one flat color, and everything else sits entirely below the top 18% of the frame. That empty area is simply more of the same background: never a separate band, stripe or panel, and nothing is cut off by it.
MOOD: an intimate human moment, solitary but warm, witty and gentle.
This is bare artwork: absolutely no masthead, title, publication name, text, letters, numbers, signage, logos, signature or border anywhere, including on small objects.`;

/**
 * The art director writes only the scene; the spec is appended here, word for word. When the LLM embedded
 * the spec itself, it paraphrased it differently each week and the covers drifted with it.
 */
export function composeCoverPrompt(scene: string): string {
  return `A full-bleed editorial illustration, portrait format.\n\nSCENE: ${scene.trim()}\n\n${ART_DIRECTION_EN}`;
}

export function artDirectorRequest(
  items: Array<{ topic: string; title: string }>,
  lang: string,
): { system: string; prompt: string } {
  return {
    system:
      "You are the cover art director for Browstack, a personal weekly digest that turns the reader's " +
      "own browsing/reading into an issue. Your job: from this week's content, find ONE observation worth " +
      "commenting on and turn it into a single visual metaphor. Do not collage multiple topics.\n\n" +
      UNTRUSTED_RULE,
    prompt:
      `This issue's topics and titles:\n${fenceWebText(JSON.stringify(items, null, 1))}\n\n` +
      `Every cover is drawn in this fixed style, which is appended to your scene automatically:\n${ART_DIRECTION_EN}\n\n` +
      `Invent a scene that works in that style: a joke that still reads as a silhouette. One setting, one or two ` +
      `people, at most four props, and nothing that depends on small detail, a crowd of objects or a busy background. Pick the hour that suits the joke ` +
      `and do not default to night: by day the background is usually cream and now and then mustard, only at night dark green-teal.\n\n` +
      `The scene must not name any real company, brand, product, publication, website or person — ` +
      `describe them generically (the image model's safety filter rejects real names). Refer to people as adults.\n\n` +
      `Output JSON: {"concept": "a concept note for the editor, <= ~60 words, written in ${lang}", ` +
      `"scene_en": "the scene in ENGLISH, 120 words at most: who is where, doing what, the few props, where the ` +
      `empty space is, and which palette color each large shape takes. Do not describe the drawing style"}. Output only JSON.`,
  };
}
