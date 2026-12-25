/**
 * Local multi-symptom crop health diagnostic triage engine.
 * Combines crop + symptom signals to rank likely issues, provide concrete
 * immediate steps, and suggest a quick confirming check (bilingual en-GH / tw).
 */

import { extractCrop, normalizeText } from "./nlp.js";

export interface DiagnosticResult {
  reply: string;
  slots: Record<string, unknown>;
}

interface SymptomRule {
  id: string;
  crops: string[];
  requiredPatterns: RegExp[];
  bonusPatterns?: RegExp[];
  en: string;
  tw: string;
}

const RULES: SymptomRule[] = [
  {
    id: "tomato_blossom_end_rot",
    crops: ["Tomato", "Pepper"],
    requiredPatterns: [/\b(?:black|brown|dark|sunken|leathery)\b/i, /\b(?:bottom|end|tip|fruit|base)\b/i],
    bonusPatterns: [/\b(?:rot|rotting|spot|patch)\b/i],
    en: "Likely cause: Blossom End Rot (calcium uptake issue from uneven watering). Immediate steps: keep soil evenly moist with mulch and avoid alternating floods and drought. Check if new developing fruits stay firm once watering stabilizes.",
    tw: "Ɛtumi yɛ Blossom End Rot (calcium ne nsuo a wɔngu no pɛpɛɛpɛ). Fa nwura kata dɔteɛ no so na gugu nsuo pɛpɛɛpɛ. Hwɛ sɛ aba foforɔ no bɛyɛ den berɛ a wogu nsuo yie.",
  },
  {
    id: "tomato_early_blight",
    crops: ["Tomato"],
    requiredPatterns: [/\b(?:brown|dark|black)\b/i, /\b(?:spot|spots|ring|rings|circle|concentric)\b/i],
    bonusPatterns: [/\b(?:leaf|leaves|lower|stem|yellow)\b/i],
    en: "Likely cause: Early Blight (fungal infection). Remove the lowest spotted leaves immediately, stake plants for airflow, avoid wetting foliage, and rotate out of tomato/pepper next season. Confirm by checking lower leaves for target-like concentric rings.",
    tw: "Ɛtumi yɛ Early Blight (fungus yareɛ). Twa ahahan a ɛwɔ aseɛ a nsensanee wɔ so no ntɛm, fa nnua to ho ma mframa nfa mu, na mfa nsuo nngu ahahan so. Hwɛ sɛ nsensanee no te sɛ ankasa nhwɛsoɔ.",
  },
  {
    id: "maize_armyworm",
    crops: ["Maize"],
    requiredPatterns: [/\b(?:hole|holes|eaten|chewed|shredded|ragged|sawdust|frass|worm|caterpillar|larva)\b/i],
    bonusPatterns: [/\b(?:whorl|leaf|leaves|funnel|heart|top)\b/i],
    en: "Likely cause: Fall Armyworm. Open the central leaf whorl early morning to check for striped caterpillars and sawdust-like droppings (frass). Hand-pick small larvae, apply ash/sand in the whorl, or spray an approved neem/bio-insecticide early.",
    tw: "Ɛtumi yɛ Fall Armyworm. Bue aburo no tirim anɔpa na hwɛ sɛ mmoawa anaa wɔn bin a ɛte sɛ nnua doteɛ wɔ mu. Yi wɔn nsa, gu nsɔ anaa anwea kakra mu, anaa fa neem aduru gu so ntɛm.",
  },
  {
    id: "maize_stalk_borer",
    crops: ["Maize"],
    requiredPatterns: [/\b(?:stem|stalk|dead heart|bore|bored|tunnel|snap|lodg)\b/i],
    en: "Likely cause: Stem/Stalk Borer. Split an affected stem carefully to confirm tunnels and cream-colored larvae inside. Destroy crop residues after harvest, plant early with the rains, and intercrop with desmodium or legumes where possible.",
    tw: "Ɛtumi yɛ Stem Borer. Pae aburo dua a asɛe no mu na hwɛ sɛ tokuro ne mmoawa wɔ mu. Hwɛ sɛ wotwa wie a wobɛsɛe nnua a asɛe no na dua ntɛm berɛ a nsuo afi aseɛ.",
  },
  {
    id: "cassava_mosaic",
    crops: ["Cassava"],
    requiredPatterns: [/\b(?:yellow|pale|mottled|mosaic|twisted|curled|distorted|stunted)\b/i],
    bonusPatterns: [/\b(?:leaf|leaves|whitefly|fly)\b/i],
    en: "Likely cause: Cassava Mosaic Disease (virus spread by whiteflies and infected stems). Confirm by checking for patchy light-yellow/green leaf distortion. Uproot badly infected young plants early and always use clean, resistant cuttings next season.",
    tw: "Ɛtumi yɛ Cassava Mosaic yareɛ (whitefly ne dua a ɛyare na ɛde ba). Hwɛ sɛ ahahan no ayɛ akokɔsradeɛ ne ahabammono a atwintwam. Tu nea ayare pii no ntɛm na fa bankye nnua pa dua afe foforɔ.",
  },
  {
    id: "cocoa_black_pod",
    crops: ["Cocoa"],
    requiredPatterns: [/\b(?:black|brown|dark|rot|rotting|slimy)\b/i],
    bonusPatterns: [/\b(?:pod|pods|fruit|rain|wet|humid)\b/i],
    en: "Likely cause: Cocoa Black Pod (Phytophthora fungus). Harvest ripe pods regularly, immediately remove and bury infected dark pods outside the farm, and prune excess canopy branches so light and airflow dry the pods.",
    tw: "Ɛtumi yɛ Cocoa Black Pod yareɛ. Twa mmɔdɔm a abere no ntɛm, yi nea ayɛ tuntum no kɔ sie akyirikyiri, na twa nkorabata pii ma owia ne mframa nka dua no.",
  },
  {
    id: "cocoa_mirids",
    crops: ["Cocoa"],
    requiredPatterns: [/\b(?:lesion|dieback|shoot|dry|scab|bug|capsid|akate|mirid|black spot)\b/i],
    en: "Likely cause: Cocoa Mirids (Akate) feeding damage. Check young shoots and pods early morning for dark oval feeding lesions and dead branch tips. Maintain balanced shade and consult your local COCOBOD/extension officer for approved seasonal control.",
    tw: "Ɛtumi yɛ Akate (Mirids) a wɔwe kookoo. Hwɛ nkorabata foforɔ ne mmɔdɔm anɔpa sɛ nsensanee tuntum wɔ so. Ma nwini pɛpɛɛpɛ na bisa COCOBOD/agric officer ma nnuro a ɛfata.",
  },
  {
    id: "cabbage_diamondback",
    crops: ["Cabbage"],
    requiredPatterns: [/\b(?:hole|holes|window|eaten|worm|caterpillar|green)\b/i],
    en: "Likely cause: Diamondback Moth caterpillars. Check the undersides of cabbage leaves for small green worms that wiggle violently when touched. Rotate away from cabbage/brassicas, net nurseries, and apply neem or Bacillus thuringiensis (Bt) early.",
    tw: "Ɛtumi yɛ Diamondback Moth mmoawa. Hwɛ cabbage ahahan ase sɛ mmoawa ahabammono nketewa wɔ hɔ. Sesa afuo no mu nnɔbae, kata nursery so, na fa neem anaa Bt aduru gu so ntɛm.",
  },
  {
    id: "plantain_black_sigatoka",
    crops: ["Plantain"],
    requiredPatterns: [/\b(?:streak|streaks|brown|black|dry|scorch|dead)\b/i, /\b(?:leaf|leaves)\b/i],
    en: "Likely cause: Black Sigatoka (fungal leaf streak disease). Remove heavily dried/spotted leaf sections (de-leafing) to cut spore spread, keep good drainage and spacing, and mulch generously so healthy leaves replace the damaged ones.",
    tw: "Ɛtumi yɛ Black Sigatoka yareɛ. Twa ahahan a awo anaa nsensanee tuntum wɔ so no yi, ma kwan ne nsuo kwan pa ntena hɔ, na fa nwura pii kata dua no ase.",
  },
  {
    id: "general_wilting",
    crops: [],
    requiredPatterns: [/\b(?:wilt|wilting|droop|drooping|limp|collapse)\b/i],
    en: "Likely causes of wilting: underwatering, root rot from waterlogging, or bacterial/fungal wilt. Quick check: dig 10 cm beside the stem—bone-dry soil means water deeply at the base; soggy/smelly roots mean stop watering and improve drainage; moist soil with wilting stems points to wilt disease (remove affected plant and rotate crops).",
    tw: "Dua a ahye/aboto taa firi nsuo a ɛnnɔɔso, ntini a aporɔ wɔ nsuo pii mu, anaa wilt yareɛ. Tu dɔteɛ 10 cm wɔ dua no nkyɛn: sɛ awo koraa a gu nsuo; sɛ ɛyɛ nsuo dodo na ɛbɔn a gyae nsuo gugu; sɛ dɔteɛ no yɛ pa nanso dua no reto a yi saa dua no.",
  },
  {
    id: "general_yellow_leaves_no_crop",
    crops: [],
    requiredPatterns: [/\b(?:yellow|yellowing|pale)\b/i, /\b(?:leaf|leaves)\b/i],
    en: "Yellow leaves usually point to nitrogen deficiency (older lower leaves turn yellow first), iron/magnesium deficiency (young leaves or veins), overwatering, or viral/fungal disease. Which crop is this? Tell me (for example, tomato, maize, or cassava) for a more specific diagnosis.",
    tw: "Ahahan a ayɛ akokɔsradeɛ no taa firi nitrogen a ɛso sua, nsuo pii a ɛgyina dɔteɛ mu, anaa yareɛ. Nnɔbae bɛn na ɛyɛ? Ka kyerɛ me (te sɛ ntoosi, aburo, anaa bankye) na menkyerɛ wo mu yie.",
  },
];

export function tryDiagnose(
  text: string,
  language: string,
): DiagnosticResult | null {
  const isTwi = language === "tw";
  const folded = normalizeText(text, true);
  const crop = extractCrop(text);

  // Guard: must look like a symptom report or health question
  const hasSymptomSignal =
    /\b(?:spot|spots|hole|holes|rot|rotting|wilt|wilting|yellow|yellowing|brown|black|curl|curled|twisted|eaten|chewed|worm|caterpillar|dry|droop|limp|dieback|lesion|streak|stunted|sick|dying|mold|powder|blight|mosaic|akate|frass|sawdust)\b/i.test(
      folded,
    );
  if (!hasSymptomSignal) return null;

  let best: SymptomRule | null = null;
  let bestScore = 0;

  for (const rule of RULES) {
    if (rule.crops.length > 0 && (!crop || !rule.crops.includes(crop))) {
      continue;
    }
    const allReq = rule.requiredPatterns.every((re) => re.test(folded));
    if (!allReq) continue;

    let score = rule.requiredPatterns.length * 2 + (rule.crops.length > 0 ? 3 : 0);
    if (rule.bonusPatterns) {
      for (const bp of rule.bonusPatterns) {
        if (bp.test(folded)) score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = rule;
    }
  }

  if (!best) return null;

  return {
    slots: {
      topic: `diagnosis_${best.id}`,
      ...(crop ? { crop } : {}),
    },
    reply: isTwi ? best.tw : best.en,
  };
}
