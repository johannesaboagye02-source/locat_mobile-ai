/**
 * Fast local BM25 knowledge retrieval engine for Ghanaian agriculture
 * and app guidance. Zero network calls, bilingual (Asante Twi & Ghanaian English).
 */

import { extractCrop, fuzzyMatchToken, tokenize } from "./nlp.js";

export interface KnowledgeEntry {
  id: string;
  topic: string;
  crop?: string;
  keywords: string[];
  en: string;
  tw: string;
}

export interface KnowledgeMatch {
  entry: KnowledgeEntry;
  score: number;
}

const STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "to",
  "of",
  "in",
  "on",
  "at",
  "for",
  "with",
  "and",
  "or",
  "my",
  "your",
  "i",
  "me",
  "you",
  "it",
  "this",
  "that",
  "do",
  "does",
  "did",
  "should",
  "can",
  "could",
  "would",
  "will",
  "about",
  "some",
  "very",
  "so",
  "how",
  "what",
  "why",
  "when",
  "where",
  "which",
  "who",
  "tell",
  "please",
  "na",
  "ne",
  "no",
  "wo",
  "me",
  "se",
  "ye",
  "yɛ",
  "sɛ",
  "ben",
  "den",
  "aden",
  "so",
  "mu",
  "fa",
]);

const SYNONYMS: Record<string, string[]> = {
  yellow: ["yellowing", "chlorosis", "pale"],
  yellowing: ["yellow", "chlorosis", "pale"],
  bug: ["pest", "insect", "worm", "aphid", "weevil"],
  bugs: ["pest", "insect", "worm", "aphid", "weevil"],
  insect: ["pest", "worm", "aphid", "weevil"],
  insects: ["pest", "worm", "aphid", "weevil"],
  caterpillar: ["armyworm", "worm", "pest", "borer"],
  worm: ["armyworm", "borer", "pest"],
  worms: ["armyworm", "borer", "pest"],
  rot: ["rotting", "blight", "fungus", "mold", "decay"],
  rotting: ["rot", "blight", "fungus", "decay"],
  dying: ["wilt", "wilting", "dry", "rot", "disease"],
  dry: ["drought", "water", "irrigation", "cure"],
  keep: ["store", "storage", "preserve", "shelf"],
  save: ["store", "storage", "preserve"],
  preserve: ["store", "storage", "dry"],
  grow: ["plant", "planting", "cultivate", "spacing", "seed"],
  growing: ["plant", "planting", "cultivate"],
  sow: ["plant", "planting", "seed"],
  manure: ["fertilizer", "compost", "nutrient", "npk"],
  compost: ["composting"],
  feed: ["fertilizer", "nutrient", "npk"],
  rain: ["season", "watering", "irrigation"],
  water: ["watering", "irrigation", "moisture", "drainage"],
  medicine: ["spray", "fungicide", "pesticide", "neem", "treat"],
  treat: ["control", "stop", "spray", "prevent", "cure"],
  cure: ["control", "stop", "treat", "prevent"],
  pick: ["harvest", "harvesting", "ripe"],
  reap: ["harvest", "harvesting"],
  spoiling: ["rot", "storage", "postharvest", "spoil"],
  spoil: ["rot", "storage", "postharvest"],
  cost: ["price", "money", "cedis"],
  ship: ["transport", "truck", "rider", "lorry", "delivery"],
  deliver: ["transport", "truck", "rider", "lorry"],
  post: ["list", "publish", "sell"],
  upload: ["list", "publish", "sell"],
  delete: ["cancel", "reset", "clear"],
  edit: ["change", "update", "modify"],
  mmoawa: ["pest", "insect", "worm"],
  oyare: ["disease", "rot", "blight", "wilt"],
  nnuro: ["fertilizer", "spray", "medicine"],
  ntoso: ["water", "watering", "irrigation"],
  ahahan: ["leaf", "leaves"],
  nkasa: ["leaf", "leaves"],
  kokoo: ["cocoa"],
  ntoosi: ["tomato"],
  aburo: ["maize"],
  bankye: ["cassava"],
  bayere: ["yam"],
  mako: ["pepper"],
  gyeene: ["onion"],
  boodee: ["plantain"],
  hen: ["poultry", "chicken"],
  hens: ["poultry", "chicken"],
  fowl: ["poultry", "chicken"],
  fowls: ["poultry", "chicken"],
  nkoko: ["poultry", "chicken"],
  apirekie: ["goat"],
  nnwan: ["sheep"],
  momo: ["mobile", "money", "payment", "scam"],
  scammer: ["scam", "fraud", "momo"],
  fraud: ["scam", "momo"],
  wildfire: ["bushfire", "fire", "firebelt"],
  bushfire: ["fire", "firebelt", "harmattan"],
  akakadro: ["ginger"],
  abrobe: ["pineapple"],
  mankani: ["cocoyam"],
  paya: ["avocado"],
};

const ENTRIES: KnowledgeEntry[] = [
  // --- TOMATO ---
  {
    id: "tomato-yellow-leaves",
    topic: "tomato_yellow_leaves",
    crop: "Tomato",
    keywords: [
      "tomato", "yellow", "yellowing", "leaves", "leaf", "chlorosis",
      "nitrogen", "overwater", "drainage", "blight", "mosaic", "iron", "magnesium", "sick",
    ],
    en: "Yellow tomato leaves usually mean nitrogen deficiency, overwatering, or early blight. Check that the soil drains well, avoid wetting the leaves when watering, remove the worst lower leaves, and apply compost or a balanced NPK fertilizer if growth looks weak.",
    tw: "Ntoosi ahahan a ayɛ akokɔsradeɛ no taa firi nitrogen a ɛso sua, nsuo pii a ɛgyina dɔteɛ mu, anaa yareɛ te sɛ blight. Hwɛ sɛ nsuo no rensɔre dɔteɛ no mu, gugu nsuo no ase faako na ɛnsɔ ahahan no, twa ahahan a asɛe no, na fa manure anaa NPK gu ho.",
  },
  {
    id: "tomato-blight-wilt",
    topic: "tomato_blight",
    crop: "Tomato",
    keywords: [
      "tomato", "blight", "brown", "spot", "spots", "black", "fungus",
      "wilt", "wilting", "drooping", "leaf", "curl", "curling", "virus", "whitefly",
    ],
    en: "Brown spots or wilting in tomato point to blight, bacterial wilt, or whitefly-spread leaf curl. Stake plants for airflow, water only at the base in the morning, remove infected plants far from the farm, and rotate crops next season.",
    tw: "Ntoosi ahahan a ayɛ biribiri, atoa anaa ahyɛ mu no taa yɛ blight, wilt, anaa whitefly mmoawa. Fa nnua to ho ma mframa nfa mu, gu nsuo anɔpa wɔ dua no ase pɛ, yi nea ɛyare no kɔ akyirikyiri, na sesa nnɔbae afe foforɔ.",
  },
  {
    id: "tomato-blossom-end-rot",
    topic: "tomato_blossom_end_rot",
    crop: "Tomato",
    keywords: ["tomato", "black", "bottom", "blossom", "end", "rot", "calcium", "uneven", "water", "fruit"],
    en: "Dark sunken patches on the bottom of tomatoes are blossom end rot, caused by uneven watering limiting calcium uptake. Keep soil evenly moist with mulch and avoid heavy swings between dry and flooded soil.",
    tw: "Ntoosi ase a ayɛ tuntum no yɛ blossom end rot, na ɛfiri nsuo a wɔngu no pɛpɛɛpɛ a ɛmma dua no nnya calcium. Fa nwura kata dɔteɛ no so na kɔ so gu nsuo pɛpɛɛpɛ.",
  },
  {
    id: "tomato-planting-spacing",
    topic: "tomato_planting",
    crop: "Tomato",
    keywords: ["tomato", "plant", "planting", "spacing", "distance", "nursery", "transplant", "season", "grow", "seed"],
    en: "Transplant tomato seedlings 3 to 4 weeks after sowing in the nursery, spacing about 50 to 60 cm between plants and 75 to 90 cm between rows. Stake them early and plant in well-drained loamy soil with full sun.",
    tw: "Tu ntoosi no firi nursery no mu wɔ adapɛn 3 kɔsi 4 akyi. Gya bɛyɛ 50 kɔsi 60 cm wɔ nnua no ntam, na gya 75 kɔsi 90 cm wɔ nsraban ntam. Fa nnua to ho ntɛm wɔ dɔteɛ pa a owia bɔ so.",
  },
  {
    id: "tomato-storage-postharvest",
    topic: "tomato_storage",
    crop: "Tomato",
    keywords: ["tomato", "store", "storage", "harvest", "crate", "crates", "spoil", "fresh", "shelf", "transport", "pack"],
    en: "Harvest tomatoes at the mature breaker stage early in the morning when cool. Always pack them in rigid ventilated crates rather than deep sacks so they do not crush, and keep them in shade away from direct heat.",
    tw: "Tete ntoosi anɔpa berɛ a nwunu wɔ hɔ. Hyehyɛ no wɔ adaka a mframa fa mu (crates) mu mmom sɛ nkotokuo na ampae na anbɔ. Fa si nwini ase na owia ammɔ no.",
  },

  // --- MAIZE ---
  {
    id: "maize-fall-armyworm",
    topic: "maize_armyworm",
    crop: "Maize",
    keywords: ["maize", "corn", "aburo", "armyworm", "fall", "worm", "caterpillar", "holes", "eat", "eaten", "leaves", "control", "stop", "spray", "pest"],
    en: "For fall armyworm on maize, scout the leaf whorl early in the morning. Hand-pick egg masses and small larvae on small plots, apply wood ash or sand mixed carefully into the whorl, or use an approved neem or recommended bio-insecticide early before larvae grow big.",
    tw: "Sɛ fall armyworm rewe wo aburo ahahan a, hwehwɛ dua no tirim anɔpa. Fa wo nsa yi nkesua ne mmoawa nketewa no, gu nsɔ anaa anwea kakra wɔ dua no tirim, anaa fa neem aduru a ɛfata gugu so ntɛm ansa na wɔanyini.",
  },
  {
    id: "maize-planting-fertilizer",
    topic: "maize_planting",
    crop: "Maize",
    keywords: ["maize", "corn", "aburo", "plant", "planting", "spacing", "fertilizer", "npk", "urea", "season", "rain", "grow", "seed", "yellow"],
    en: "Plant maize at the start of reliable rains at roughly 75 to 80 cm between rows and 40 cm between stands, 2 seeds per hill. Apply basal NPK 1 to 2 weeks after emergence and top-dress with nitrogen (urea or sulphate of ammonia) around week 4 to 5, keeping the plot weed-free.",
    tw: "Dua aburo berɛ a nsuo afi aseɛ retɔ yie. Gya bɛyɛ 75 kɔsi 80 cm wɔ nsraban ntam ne 40 cm wɔ nnua ntam, aba mmienu wɔ tokuro biara mu. Fa NPK gu ho adapɛn 1 kɔsi 2 akyi na fa urea anaa ammonia gu ho dapɛn 4 kɔsi 5 mu, na dɔ nwura no.",
  },
  {
    id: "maize-drying-storage",
    topic: "maize_storage",
    crop: "Maize",
    keywords: ["maize", "corn", "aburo", "store", "storage", "dry", "drying", "weevil", "weevils", "moisture", "pics", "bag", "bags", "mold", "aflatoxin"],
    en: "Dry maize thoroughly until kernels crack cleanly under your teeth (about 12 to 13% moisture) on tarpaulins or raised mats, never bare soil. Store in sealed hermetic PICS bags on wooden pallets away from walls to prevent weevils and mold.",
    tw: "Ma aburo no nwo yie (bɛyɛ 12 kɔsi 13% moisture) wɔ tarpaulin anaa kɛtɛ so, ɛnyɛ dɔteɛ so tẽẽ. Fa gu PICS kotokuo a ɛmu si no mu na fa si nnua so mma ɛnka ɔfasuo na mmoawa anaa efĩ anka no.",
  },

  // --- YAM ---
  {
    id: "yam-planting-barn",
    topic: "yam_planting",
    crop: "Yam",
    keywords: ["yam", "bayere", "plant", "mound", "sett", "seed", "spacing", "stake", "mulch", "harvest", "grow"],
    en: "Plant clean yam setts in raised mounds spaced about 1 m apart, cap each mound with dry mulch to conserve moisture and keep soil cool, and stake vines early so leaves get strong sunlight for bigger tubers.",
    tw: "Dua bayerɛ wɔ apɔso a ɛwɔ kwan bɛyɛ 1 m wɔ wɔn ntam. Fa nwura a awo kata apɔso no so na nwunu ne nsuo atena mu, na fa nnua to nhama no ho ntɛm ma owia bɔ ahahan no na bayerɛ no aso.",
  },
  {
    id: "yam-storage-rot",
    topic: "yam_storage",
    crop: "Yam",
    keywords: ["yam", "bayere", "store", "storage", "barn", "rot", "rotting", "dry", "fungus", "bruise", "harvest", "shelf"],
    en: "Harvest yams carefully without bruising the skin, cure them in shade for a few days so cuts heal, and store tubers vertically on shaded, airy racks in a yam barn. Check regularly and remove any soft or rotting tubers immediately.",
    tw: "Tu bayerɛ no brɛoo mma ɛmpira. Fa si nwini ase nna kakra ma n'atwa so nwo, na fa si bayerɛ dan a mframa fa mu yie mu. Hwɛ mu daa na yi nea ɛreporɔ no ntɛm.",
  },

  // --- CASSAVA ---
  {
    id: "cassava-mosaic-disease",
    topic: "cassava_mosaic",
    crop: "Cassava",
    keywords: ["cassava", "bankye", "mosaic", "virus", "yellow", "twisted", "curled", "leaves", "stunted", "whitefly", "disease"],
    en: "Yellow twisted cassava leaves usually signal Cassava Mosaic Disease, spread by whiteflies and infected stem cuttings. Always plant healthy, disease-free cuttings from resistant varieties, and uproot badly infected young plants early.",
    tw: "Bankye ahahan a ayɛ akokɔsradeɛ na atwintwam no taa yɛ Cassava Mosaic yareɛ a whitefly ne dua a ɛyare na ɛde ba. Fa bankye nnua pa a ɛnni yareɛ nko ara dua, na tu nnua nketewa a ayare pii no ntɛm.",
  },
  {
    id: "cassava-planting-storage",
    topic: "cassava_planting",
    crop: "Cassava",
    keywords: ["cassava", "bankye", "plant", "planting", "cutting", "cuttings", "spacing", "harvest", "store", "storage", "gari", "rot", "grow"],
    en: "Plant mature healthy cassava stems (20 to 25 cm cuttings) at 1 m × 1 m spacing. Avoid waterlogged fields to prevent root rot. Once harvested, fresh cassava spoils within 2 to 3 days, so process or sell it quickly.",
    tw: "Dua bankye nnua pa (20 kɔsi 25 cm) wɔ kwan 1 m × 1 m ntam. Mfa nnya wɔ baabi a nsuo gyina na ntini no amporɔ. Sɛ wotu bankye a ɛsɛe wɔ nna 2 kɔsi 3 mu, enti tɔn anaa fa yɛ gari ntɛm.",
  },

  // --- PLANTAIN ---
  {
    id: "plantain-care-planting",
    topic: "plantain_care",
    crop: "Plantain",
    keywords: ["plantain", "boodee", "sucker", "suckers", "plant", "spacing", "mulch", "wind", "fall", "weevil", "nematode", "harvest", "grow"],
    en: "Use healthy sword suckers pared clean to reduce weevils and nematodes. Space plantains 2.5 to 3 m apart, mulch heavily with organic matter to hold moisture, prop heavy fruiting bunches against wind, and leave 1 healthy follower sucker per mat.",
    tw: "Fa bɔɔdeɛ mma pa a asie ahoɔden a woapepa ho yie dua na mmoawa anka no. Gya 2.5 kɔsi 3 m ntam, fa nwura pii kata aseɛ na nsuo ntena mu, fa nnua so bɔɔdeɛ a aso no mma mframa mmɔ ngu, na gya ɔba baako pɛ wɔ dua biara ase.",
  },

  // --- PEPPER ---
  {
    id: "pepper-care-pests",
    topic: "pepper_care",
    crop: "Pepper",
    keywords: ["pepper", "mako", "chili", "chilli", "plant", "leaves", "curl", "thrips", "mites", "aphids", "yellow", "harvest", "dry", "store"],
    en: "Peppers need warm sun, steady moisture, and good drainage. Curled leaves often come from thrips, mites, or aphids—check the undersides of leaves and use insecticidal soap or neem spray. Dry peppers on clean raised surfaces before bagging.",
    tw: "Mako hia owia ne nsuo pɛpɛɛpɛ nanso ɛmpɛ nsuo a ɛgyina. Ahahan a atwintwam no taa firi mmoawa nketewa (thrips, mites, aphids)—hwɛ ahahan no ase na fa samina nsuo anaa neem aduru gu so. Ma mako no nwo yie wɔ baabi a ɛtew ansa na wode agu kotokuo mu.",
  },

  // --- ONION ---
  {
    id: "onion-care-storage",
    topic: "onion_care",
    crop: "Onion",
    keywords: ["onion", "gyeene", "bulb", "plant", "watering", "harvest", "cure", "dry", "store", "storage", "rot", "purple", "blotch"],
    en: "Stop watering onions about 1 to 2 weeks before harvest so bulbs firm up and skins tighten. After pulling, cure them in dry shade until the necks are completely dry and papery, then store in slatted crates or mesh bags with strong airflow.",
    tw: "Gyae gyeene nsuo gugu adapɛn 1 kɔsi 2 ansa na woatu na ama n'anim ayɛ den. Sɛ wotu wie a, ma no nwo wɔ nwini a awo ase kɔsi sɛ ne kɔn bɛwo yie, na fa gu adaka anaa nkotokuo a mframa fa mu mu.",
  },

  // --- RICE ---
  {
    id: "rice-care-storage",
    topic: "rice_care",
    crop: "Rice",
    keywords: ["rice", "emo", "paddy", "plant", "transplant", "weed", "water", "bird", "blast", "harvest", "dry", "mill", "store"],
    en: "Keep rice plots well weeded during the first 6 weeks, as weeds sharply cut yields. Harvest when about 80 to 85% of grains on the panicle turn golden brown, thresh promptly, and dry paddy evenly before milling or bagging.",
    tw: "Dɔ nwura wɔ ɛmo afuo mu yie wɔ adapɛn 6 a ɛdi kan no mu. Twa ɛmo no berɛ a bɛyɛ 80 kɔsi 85% ayɛ sika kɔkɔɔ, boro no ntɛm, na ma no nwo pɛpɛɛpɛ ansa na woayam anaa wode agu kotokuo mu.",
  },

  // --- COWPEA / BEANS ---
  {
    id: "cowpea-care-weevils",
    topic: "cowpea_care",
    crop: "Cowpea",
    keywords: ["cowpea", "beans", "bean", "adua", "plant", "spacing", "aphids", "weevil", "weevils", "store", "storage", "pics", "pod"],
    en: "Cowpea fixes its own nitrogen, so go light on nitrogen fertilizer and focus on phosphorus if needed. Watch flowering pods for aphids and pod borers. After drying thoroughly, store cowpeas in airtight PICS bags to stop storage weevils.",
    tw: "Adua tumi yɛ ne nitrogen ankasa, enti mfa nitrogen pii nngu ho. Hwɛ nhwiren ne mmɛtɛ no yie sɛ mmoawa nni mu. Sɛ awo yie a, fa gu PICS kotokuo a ɛmu si no mu na mmoawa (weevils) anwe.",
  },

  // --- COCOA ---
  {
    id: "cocoa-black-pod-swollen-shoot",
    topic: "cocoa_disease",
    crop: "Cocoa",
    keywords: ["cocoa", "kookoo", "black", "pod", "rot", "swollen", "shoot", "virus", "capsid", "disease", "prune", "shade", "ferment", "dry"],
    en: "Prevent cocoa black pod by pruning excess branches for airflow and light, harvesting ripe pods on time, and removing dark infected pods immediately. For swollen shoot virus, report suspected trees to extension officers and replace with approved varieties. Ferment beans 5 to 6 days and sun-dry slowly on raised mats.",
    tw: "Si kookoo black pod ano denam nkorabata pii a wobɛtwa ama mframa ne owia akɔ mu, ne mmɔdɔm a abere a wobɛtwa ntɛm na woyi nea asɛe no. Sɛ wohu swollen shoot yareɛ a, ka kyerɛ agric officers. Ma kookoo no nnyɛ fermented nna 5 kɔsi 6 na ma no nwo owia so wɔ kɛtɛ a ɛkorɔn so.",
  },

  // --- GROUNDNUT / OKRA / GARDEN EGG / GINGER / CABBAGE / FRUIT ---
  {
    id: "groundnut-care",
    topic: "groundnut_care",
    crop: "Groundnut",
    keywords: ["groundnut", "peanut", "nkate", "plant", "harvest", "dry", "aflatoxin", "mold", "store", "shell"],
    en: "Harvest groundnuts when the inside of most shells turns dark brown and pods pull off cleanly. Dry pods thoroughly on clean raised mats before bagging so mold and aflatoxin do not develop in storage.",
    tw: "Tu nkateɛ berɛ a ne hono mu adane tuntum. Ma no nwo yie wɔ kɛtɛ a ɛtew so ansa na wode agu kotokuo mu na efĩ ne aflatoxin amma mu.",
  },
  {
    id: "okra-garden-egg-care",
    topic: "vegetables_care",
    crop: "Okra",
    keywords: ["okra", "okro", "nkruma", "garden", "egg", "nyaadewa", "plant", "harvest", "pick", "pest", "aphids", "yellow"],
    en: "Pick okra every 2 to 3 days while pods are tender—leaving old pods slows new growth. Both okra and garden egg respond well to regular weeding, mulch, and checking under leaves for aphids and mites.",
    tw: "Tete nkruma nna 2 kɔsi 3 biara berɛ a ɛyɛ mmerɛ—sɛ wogyae nea akyɛ no so a, ɛmma foforɔ nso ntɛm. Nkruma ne nyaadewa nyinaa pɛ nwura a wɔdɔ no daa ne nwura a wɔde kata aseɛ.",
  },
  {
    id: "general-soil-fertilizer",
    topic: "soil_health",
    keywords: ["soil", "fertilizer", "compost", "manure", "npk", "ph", "mulch", "mulching", "organic", "crop", "rotation", "nutrient", "poor"],
    en: "Healthy Ghanaian soils thrive on organic matter: mix in well-rotted compost or poultry manure before planting, cover bare soil with mulch to hold moisture and stop weeds, and rotate legumes like cowpea or groundnut with maize or tomatoes to restore nitrogen naturally.",
    tw: "Dɔteɛ pa hia manure anaa compost a abɔ yie ansa na woadua. Fa nwura kata dɔteɛ no so na nsuo ntena mu na nwura ammɔ. Sesa nnɔbae bere biara—fa adua anaa nkateɛ dua wɔ baabi a na aburo anaa ntoosi wɔ na ɛbɛma dɔteɛ no ahoɔden.",
  },
  {
    id: "general-watering-irrigation",
    topic: "watering",
    keywords: ["water", "watering", "irrigate", "irrigation", "drip", "morning", "evening", "dry", "season", "drought", "rain", "often"],
    en: "Water deeply in the early morning at the base of plants rather than lightly spraying leaves at night—this reduces evaporation and fungal disease. Mulching around roots cuts water loss significantly during dry spells.",
    tw: "Gu nsuo pii anɔpa wɔ dua no ase pɛ, mmom sɛ anadwo a wobɛgu so ahahan so—wei boa ma nsuo no kɔ dɔteɛ mu yie na ɛsi yareɛ ano. Nwura a wode bɛkata aseɛ no boa ma nsuo no nhyew ntɛm.",
  },
  {
    id: "general-pest-ipm",
    topic: "pest_management",
    keywords: ["pest", "pests", "insect", "insects", "aphid", "aphids", "whitefly", "neem", "spray", "organic", "natural", "chemical", "safe", "safety"],
    en: "Walk your farm weekly to catch pests early before spraying. Start with field sanitation, removing damaged leaves, and gentle options like neem or soapy water. If you ever use a chemical pesticide, follow the label dose, wear protective gear, and respect the pre-harvest waiting period.",
    tw: "Kɔsra wo afuo dapɛn biara na hu mmoawa ntɛm. Hyɛ aseɛ fa ahotew, yi ahahan a asɛe, na fa neem anaa samina nsuo yɛ aduru. Sɛ wode nnuro a ɛyɛ den yɛ adwuma a, di label no so, hyɛ ahobammɔ nneɛma, na twɛn nna a wɔahyɛ ansa na woatwa.",
  },
  {
    id: "general-postharvest-market",
    topic: "postharvest_grading",
    keywords: ["grade", "grading", "sort", "sorting", "sell", "market", "buyers", "loss", "spoil", "profit", "income", "better", "price", "crates", "bags"],
    en: "Farmers earn better prices when they sort produce by size and ripeness before going to market—damaged pieces spoil good ones quickly and lower the whole crate's price. Harvest cool, pack in sturdy crates for soft crops, and compare buyers before closing a deal.",
    tw: "Akuafoɔ nya boɔ pa berɛ a wɔpaepae nnɔbae no mu sɛdeɛ ɛkɛseɛ ne ɛbere teɛ ansa na wɔde akɔ gua—nea asɛe no sɛe nea ɛyɛ no ntɛm. Twa anɔpa, hyehyɛ adaka mu, na hwɛ atɔfoɔ pii ansa na woatɔn.",
  },

  // --- APP HELP & HONESTY ---
  {
    id: "app-how-selling-works",
    topic: "app_selling",
    keywords: ["sell", "list", "publish", "gharvest", "how", "work", "confirm", "confirmation", "listing", "create", "marketplace", "connected", "offline"],
    en: "To sell on this app, say or type something like 'Sell 20 bags of maize at 150 cedis'. I will fill in the details, ask you to confirm with yes or no, and never publish without your approval. Note that the GHarvest marketplace adapter is currently disconnected in this build, so no live listings are published yet.",
    tw: "Sɛ wopɛ sɛ wotɔn adeɛ wɔ ha a, ka sɛ 'Tɔn aburo nkotokuo 20 a baako yɛ 150 cedis'. Mɛkyerɛ nsɛm no nyinaa na mabisa wo aane anaa daabi ansa na mepublish. Seesei GHarvest gua no nni connection, enti wɔmpublish live listing biara.",
  },
  {
    id: "app-transport-help",
    topic: "app_transport",
    keywords: ["transport", "truck", "rider", "lorry", "okada", "aboboyaa", "how", "book", "find", "delivery", "carry", "hire"],
    en: "Say 'Find transport' or 'Open transport' to jump to the Transport & Riders screen, where trucks, riders, okada, and aboboyaa options are managed.",
    tw: "Ka sɛ 'Hwehwɛ lɔre' anaa 'Bue transport' na mɛde wo akɔ baabi a wobɛnya lɔre, okada, anaa aboboyaa.",
  },
  {
    id: "app-market-prices-honesty",
    topic: "app_prices",
    keywords: ["live", "today", "current", "real", "market", "price", "prices", "rate", "cost", "how", "much", "ghana"],
    en: "I do not have a live market price feed connected right now, so I will not guess today's price. Say 'Open market' to check the Market screen, or tell me your quantity and unit price and I can calculate the total and profit for you.",
    tw: "Seesei me nni live gua boɔ feed biara, enti merentwa atoro nka nnɛ boɔ. Ka sɛ 'Bue gua' na kɔhwɛ Market screen no so, anaa ka dodow ne baako boɔ na mɛbu ne nyinaa ama wo.",
  },
  {
    id: "app-language-help",
    topic: "app_language",
    keywords: ["language", "twi", "asante", "english", "switch", "change", "voice", "speak"],
    en: "I understand both Asante Twi and Ghanaian English. You can switch the language dropdown at the top of the screen, or simply type in Twi or English and I will follow your language.",
    tw: "Mete Asante Twi ne Ghanaian English nyinaa. Wobɛtumi asesa kasa no wɔ screen no atifi, anaa kyerɛw wɔ Twi anaa English mu na mɛdi wo akyi.",
  },

  // --- ADDITIONAL GHANA CROPS ---
  {
    id: "ginger-care-storage",
    topic: "ginger_care",
    crop: "Ginger",
    keywords: ["ginger", "akakadro", "rhizome", "plant", "mulch", "wilt", "rot", "harvest", "cure", "dry", "store"],
    en: "Plant plump ginger rhizome pieces with 2 to 3 buds in light, well-drained sandy-loam soil and mulch thickly to hold moisture and suppress weeds. Avoid waterlogging to prevent rhizome rot. Harvest after 8 to 10 months when leaves yellow and dry, then wash gently and shade-cure before marketing.",
    tw: "Dua akakadro pa wɔ dɔteɛ a ɛyɛ mmerɛ na nsuo ngyina mu, na fa nwura pii kata so. Twa wɔ abosome 8 kɔsi 10 akyi berɛ a ahahan no ayɛ akokɔsradeɛ, hohoro brɛoo, na ma no nwo wɔ nwini ase.",
  },
  {
    id: "cabbage-care-pests",
    topic: "cabbage_care",
    crop: "Cabbage",
    keywords: ["cabbage", "nursery", "transplant", "spacing", "head", "firm", "diamondback", "moth", "worm", "black", "rot", "harvest"],
    en: "Transplant cabbage seedlings 4 weeks after sowing at 45 to 60 cm spacing. Cool dry-season nights produce firmer heads. Scout leaf undersides weekly for diamondback moth worms, remove black-rot leaves promptly, and harvest once heads feel solid and compact.",
    tw: "Tu cabbage firi nursery adapɛn 4 akyi na gya 45 kɔsi 60 cm ntam. Nwunu boa ma ne tiri yɛ den. Hwɛ ahahan ase dapɛn biara sɛ mmoawa (diamondback moth) wɔ hɔ, na twa berɛ a ne tiri ayɛ den yie.",
  },
  {
    id: "watermelon-care-ripeness",
    topic: "watermelon_care",
    crop: "Watermelon",
    keywords: ["watermelon", "melon", "ripe", "ripeness", "harvest", "thump", "tendril", "mildew", "powdery", "spacing", "pollination", "bee"],
    en: "Space watermelons about 2 m between rows and 1 m between hills in full sun with steady watering during fruit swell. Test ripeness by checking for a brown dried tendril near the stem, a creamy yellow ground spot, and a dull hollow thump. Pad fruits with dry grass during transport to prevent bruising.",
    tw: "Gya 2 m wɔ watermelon nsraban ntam ne 1 m wɔ nnua ntam wɔ owia pa mu. Sɛ wobɛhu sɛ abere a: nhama ketewa a ɛbɛn dua no ayɛ biribiri/awo, aseɛ ayɛ akokɔsradeɛ, na wobɔ so a ɛgyegye sɛ nea ɛmu da hɔ.",
  },
  {
    id: "pineapple-care",
    topic: "pineapple_care",
    crop: "Pineapple",
    keywords: ["pineapple", "abrobe", "sucker", "slip", "crown", "plant", "spacing", "acid", "soil", "harvest", "sugar", "bruise"],
    en: "Plant uniform pineapple suckers or slips in well-drained, slightly acidic soil with raised beds to stop root rot. Keep rows weed-free and harvest when the basal eyes turn yellow-orange and the fruit smells sweet; handle gently since pineapples bruise easily and do not ripen sweeter after picking.",
    tw: "Dua abrobɛ mma a ɛsɛ wɔ dɔteɛ a nsuo ngyina mu so. Dɔ nwura no daa na twa berɛ a n'aseɛ ayɛ akokɔsradeɛ na ɛbɔ hua dɛdɛ. Fa so brɛoo na ammɔ.",
  },
  {
    id: "mango-citrus-care",
    topic: "tree_fruits_care",
    crop: "Mango",
    keywords: ["mango", "orange", "citrus", "ankaa", "fruit", "fly", "flies", "anthracnose", "prune", "pruning", "harvest", "flower"],
    en: "For mango and citrus trees, prune internal dead or crowded branches after harvest to boost sunlight and reduce fungal anthracnose. Pick up and bury fallen rotting fruits every week to break the fruit fly cycle, and harvest gently using picking poles rather than shaking the tree.",
    tw: "Twa mango ne ankaa nkorabata a awo anaa ayɛ pii dodo no wotwa wie a na owia ne mframa akɔ mu. Sesaw aba a ahwe ase aporɔ no kɔ sie dapɛn biara na fruit flies anwo pii, na fa dua tenten tete aba no brɛoo.",
  },
  {
    id: "soybean-care",
    topic: "soybean_care",
    crop: "Soybean",
    keywords: ["soybean", "soya", "inoculant", "nitrogen", "plant", "pod", "shatter", "harvest", "dry", "store"],
    en: "Soybean fixes its own nitrogen—use recommended rhizobia inoculant at planting for higher yields in Ghana's Northern and Transitional zones. Harvest promptly when pods turn brown and seeds rattle so pods do not shatter open in the field, then dry well before bagging.",
    tw: "Soybean tumi yɛ ne nitrogen ankasa—fa rhizobia inoculant boa aba no ansa na woadua wɔ Northern anaa Transitional zone. Twa ntɛm berɛ a mmɛtɛ no adane biribiri na ampae wɔ afuo mu, na ma no nwo yie.",
  },
  {
    id: "sorghum-millet-care",
    topic: "dryland_grains",
    crop: "Sorghum",
    keywords: ["sorghum", "guinea", "corn", "millet", "drought", "dry", "north", "striga", "witchweed", "bird", "birds", "harvest"],
    en: "Sorghum and millet thrive in drier northern rainfall where maize struggles. Rotate with cowpea or groundnut to starve Striga witchweed, weed early, guard ripening heads against birds, and dry grain thoroughly before storage.",
    tw: "Sorghum ne millet bɔ yie wɔ Northern Ghana baabi a nsuo nni pii. Sesa no ne adua anaa nkateɛ na ɛbɛkum Striga nwura, dɔ nwura ntɛm, na hwɛ aba no yie mma nnomaa anwe.",
  },
  {
    id: "sweet-potato-cocoyam",
    topic: "roots_tubers_extra",
    crop: "Sweet Potato",
    keywords: ["sweet", "potato", "cocoyam", "taro", "mankani", "vine", "ridge", "weevil", "cure", "shade", "plant"],
    en: "Plant sweet potato vines on well-drained ridges and earth up cracks around roots so sweet potato weevils cannot enter; cure harvested roots in warm shade for several days. Cocoyam (mankani) prefers partial shade and moist but well-drained loamy soil.",
    tw: "Dua sweet potato nhama wɔ apɔso so na siesie dɔteɛ a apae no na mmoawa anka ntini no. Mankani (cocoyam) pɛ nwini kakra ne dɔteɛ a nsuo wɔ mu nanso ɛngyina mu.",
  },
  {
    id: "avocado-care",
    topic: "avocado_care",
    crop: "Avocado",
    keywords: ["avocado", "pear", "paya", "grafted", "tree", "spacing", "root", "rot", "drainage", "ripe", "harvest"],
    en: "Plant grafted avocado seedlings at 8 to 10 m spacing on deep, well-drained ground—standing water quickly causes Phytophthora root rot. Mature avocados only soften after picking, so pick a test fruit first and verify it ripens smoothly without shriveling.",
    tw: "Dua avocado (paya) nnua a wɔayɛ grafted no wɔ kwan 8 kɔsi 10 m ntam wɔ baabi a nsuo ngyina mu. Tete baako sɔ hwɛ ansa na woatwa ne nyinaa sɛ ɛbɛbere yie.",
  },

  // --- GHANA ZONES, CLIMATE & SAFETY ---
  {
    id: "harmattan-bushfire-safety",
    topic: "harmattan_safety",
    keywords: ["harmattan", "dry", "season", "wind", "dust", "bushfire", "fire", "firebelt", "wildfire", "mulch", "protect"],
    en: "During the Harmattan dry season (November–February), clear 4 to 5 meter firebelts around farms, barns, and tree crops before grass dries out. Apply mulch around young seedlings, water early morning, and never burn crop residues on windy afternoons.",
    tw: "Harmattan berɛ (November–February), twa firebelt (bɛyɛ 4 kɔsi 5 m) twa wo afuo ne bayerɛ dan ho ansa na nwura no awo. Fa nwura kata nnua nketewa ase na mfa gya nhye nwura mframa mu.",
  },
  {
    id: "ghana-rainfall-zones",
    topic: "ghana_zones",
    keywords: ["rainy", "season", "zones", "major", "minor", "northern", "southern", "transitional", "climate", "weather", "bimodal"],
    en: "Southern and Forest Ghana have two rainy seasons: Major (March–July) and Minor (September–November). The Transitional zone (Bono/Techiman) is similar but starts slightly earlier for yams. Northern Savannah has one rainy season (May–October), followed by dry Harmattan (November–February).",
    tw: "Southern ne Forest Ghana wɔ nsuo berɛ mmienu: Kɛseɛ (March–July) ne Ketewa (September–November). Northern Savannah wɔ nsuo berɛ baako pɛ (May–October), na Harmattan ba (November–February).",
  },
  {
    id: "compost-making-guide",
    topic: "compost_guide",
    keywords: ["compost", "composting", "make", "making", "build", "prepare", "pit", "pile", "heap", "brown", "green", "turn", "weeks"],
    en: "Make farm compost by layering dry brown materials (straw, dry leaves) with fresh green materials (crop scraps, manure) plus a little topsoil and water so the pile feels like a wrung-out sponge. Turn every 2 weeks for airflow; dark earthy compost is ready in 8 to 12 weeks.",
    tw: "Sɛ wobɛyɛ compost a, hyehyɛ nwura a awo (straw, ahahan awo) ne nea ɛyɛ foforɔ (afuo nwura, manure) ne dɔteɛ kakra na gu nsuo kakra so. Dane no adapɛn mmienu biara; ɛbɛyɛ yie adapɛn 8 kɔsi 12 mu.",
  },
  {
    id: "seed-germination-test",
    topic: "seed_test",
    keywords: ["seed", "seeds", "viability", "germination", "test", "old", "sprout", "cloth", "plant", "quality"],
    en: "Before planting saved seeds, run a quick germination test: place 10 seeds inside a damp folded cloth or tissue for 4 to 7 days. If 8 or more sprout, plant normally; 5 to 7 means sow extra seeds per hole; under 5 means replace the seed lot.",
    tw: "Ansa na wobɛdua aba a wode asie no, sɔ hwɛ: fa aba 10 gu ntoma a afɔ mu nna 4 kɔsi 7. Sɛ 8 anaa nea ɛboro saa fifi a ɛyɛ pa; 5 kɔsi 7 a dua aba pii; sɛ ɛwɔ 5 ase a sesa aba no.",
  },
  {
    id: "rainwater-drip-irrigation",
    topic: "irrigation_tips",
    keywords: ["drip", "irrigation", "bucket", "rainwater", "tank", "conserve", "save", "water", "dry", "spell", "hose"],
    en: "Low-cost bucket drip kits save up to half the water compared to overhead watering and keep leaves dry to reduce blight. Collect roof or runoff rainwater into covered drums during heavy rains to bridge short dry spells.",
    tw: "Bucket drip irrigation boa ma wode nsuo ketewa gugu nnɔbae ase na ɛmma ahahan no mfɔ mma blight. Boaboa osunsuo ano gu barrels a wɔakata so mu na fa di dwuma wɔ nsuo a ɛnnɔɔso berɛ mu.",
  },

  // --- LIVESTOCK & AQUACULTURE BASICS ---
  {
    id: "poultry-basics",
    topic: "poultry_care",
    keywords: ["poultry", "chicken", "chickens", "broiler", "layer", "egg", "eggs", "bird", "birds", "coop", "newcastle", "vaccine", "feed"],
    en: "Keep poultry coops dry with clean wood-shaving litter, good ventilation, and constant fresh water. Follow a veterinarian-guided vaccination schedule (especially Newcastle and Gumboro diseases), quarantine new birds, and wash hands/boots before entering the pen.",
    tw: "Ma nkokɔ dan mu nwo na ɛntew, mframa nfa mu yie, na ma wɔn nsuo foforɔ daa. Di vet doctor vaccine nhyehyɛe so (te sɛ Newcastle ne Gumboro), na ma nkokɔ foforɔ ntena baabi foforɔ kakra ansa.",
  },
  {
    id: "goat-sheep-basics",
    topic: "ruminant_care",
    keywords: ["goat", "goats", "sheep", "livestock", "animal", "deworm", "shelter", "hoof", "feed", "salt", "lick", "ppr"],
    en: "Give goats and sheep dry, raised, rain-proof shelters to prevent pneumonia and foot rot. Provide clean water, browse/forage plus mineral salt licks, deworm regularly with veterinary advice, and vaccinate against PPR disease.",
    tw: "Ma mmirekie ne nnwan dan a ɛso wɔ hɔ na nsuo nhyɛn mu mma wɔannyare. Ma wɔn nsuo pa, aduane ne nkyene block, ma wɔn aduru a ɛyi nsɔn/mmoawa, na fa vet PPR vaccine ma wɔn.",
  },
  {
    id: "tilapia-catfish-basics",
    topic: "aquaculture_care",
    keywords: ["fish", "tilapia", "catfish", "pond", "aquaculture", "water", "oxygen", "feed", "feeding", "stocking"],
    en: "In tilapia or catfish ponds, monitor water color (light green is healthy, dark smelly water signals low oxygen—flush or aerate immediately). Feed twice daily around the same spots only as much as fish eat in 15 to 20 minutes to avoid fouling the water.",
    tw: "Wɔ tilapia anaa catfish pond mu no, hwɛ nsuo no ahosuo (ahabammono kakra yɛ pa; sɛ ɛbɔn anaa ɛyɛ tuntum a sesa nsuo no ntɛm). Ma wɔn aduane mprenu da koro nea wɔbɛtumi adi simma 15 kɔsi 20 mu.",
  },

  // --- BUSINESS, RECORDS & SAFETY ---
  {
    id: "momo-payment-safety",
    topic: "payment_safety",
    keywords: ["momo", "mobile", "money", "scam", "fraud", "pay", "payment", "buyer", "pin", "code", "safe", "safety", "verify"],
    en: "Stay safe with Mobile Money payments when selling: NEVER share your MoMo PIN, OTP, or dial a code a buyer reads to you. Always open your official MoMo menu/app to verify the actual balance increased—never trust SMS screenshots alone before handing over produce.",
    tw: "Mobile Money ahobammɔ: MMFA wo MoMo PIN, OTP, anaa code biara mma buyer biara. Bue wo ankasa MoMo menu/app no hwɛ sɛ sika no aba mu ampa—mma SMS screenshot nko ara nnaadaa wo ansa na woama nnɔbae no.",
  },
  {
    id: "cooperative-group-selling",
    topic: "group_selling",
    keywords: ["cooperative", "coop", "group", "bulk", "aggregate", "negotiate", "buyers", "better", "price", "share", "transport"],
    en: "Joining a farmer cooperative lets you pool produce into truckload volumes, cut transport cost per bag, buy fertilizer/seeds in bulk at lower prices, and negotiate stronger deals directly with wholesalers or processors.",
    tw: "Sɛ wokɔ akuafoɔ kuo (cooperative) mu a, mobɛtumi abom atɔn nnɔbae pii, atew lɔre sika so, atɔ manure ne aba boɔ pa, na mo ne atɔfoɔ akɛseɛ adi dwuma yie.",
  },
  {
    id: "farm-record-keeping",
    topic: "record_keeping",
    keywords: ["record", "records", "bookkeeping", "track", "expense", "expenses", "profit", "accounting", "ledger", "money", "loss"],
    en: "Track every seed, fertilizer, labor, and transport expense alongside total sales so you know which crops truly make profit. You can use me right now—say 'Log expense 200 cedis for fertilizer' or 'Show my farm balance' to keep a quick session tally.",
    tw: "Kyerɛw sika biara a wode tɔ aba, manure, adwumayɛfoɔ ne lɔre, ne sika a wonya firi sales mu. Wobɛtumi aka sɛ 'Log expense 200 cedis for fertilizer' anaa 'Show my farm balance' wɔ session yi mu.",
  },
];

// ---------------------------------------------------------------------------
// Pre-computed BM25 Index (built once at module initialization in <1ms)
// ---------------------------------------------------------------------------

interface IndexedDoc {
  entry: KnowledgeEntry;
  termFreq: Map<string, number>;
  length: number;
  keywordSet: Set<string>;
}

const DOC_TERMS: IndexedDoc[] = [];
const DOC_FREQ = new Map<string, number>();
let AVG_DOC_LEN = 1;

function expandTokens(rawTokens: string[]): string[] {
  const expanded = new Set<string>();
  for (const tok of rawTokens) {
    if (tok.length <= 1 || STOPWORDS.has(tok)) continue;
    expanded.add(tok);
    // Light plural stemming
    if (tok.length > 4 && tok.endsWith("ies")) {
      expanded.add(tok.slice(0, -3) + "y");
    } else if (tok.length > 4 && tok.endsWith("es")) {
      expanded.add(tok.slice(0, -2));
    } else if (tok.length > 3 && tok.endsWith("s")) {
      expanded.add(tok.slice(0, -1));
    }
    const syns = SYNONYMS[tok];
    if (syns) {
      for (const s of syns) expanded.add(s);
    }
  }
  return Array.from(expanded);
}

(function buildIndex() {
  let totalLen = 0;
  for (const entry of ENTRIES) {
    const raw = [
      ...entry.keywords,
      ...tokenize(entry.topic.replace(/_/g, " "), true),
      ...(entry.crop ? tokenize(entry.crop, true) : []),
    ];
    const termFreq = new Map<string, number>();
    const keywordSet = new Set<string>();
    for (const token of raw) {
      const t = token.toLowerCase();
      if (!t || STOPWORDS.has(t)) continue;
      termFreq.set(t, (termFreq.get(t) ?? 0) + 1);
      keywordSet.add(t);
    }
    const length = Math.max(1, raw.length);
    totalLen += length;
    DOC_TERMS.push({ entry, termFreq, length, keywordSet });

    for (const uniqueTerm of termFreq.keys()) {
      DOC_FREQ.set(uniqueTerm, (DOC_FREQ.get(uniqueTerm) ?? 0) + 1);
    }
  }
  AVG_DOC_LEN = DOC_TERMS.length > 0 ? totalLen / DOC_TERMS.length : 1;
})();

const ALL_VOCAB = Array.from(DOC_FREQ.keys());

function bm25Idf(term: string): number {
  const n = DOC_TERMS.length;
  const df = DOC_FREQ.get(term) ?? 0;
  return Math.log(1 + (n - df + 0.5) / (df + 0.5));
}

export function searchKnowledge(
  query: string,
  minScore = 2.0,
): KnowledgeMatch | null {
  const rawTokens = tokenize(query, true);
  if (rawTokens.length === 0) return null;

  const queryCrop = extractCrop(query);
  const expanded = expandTokens(rawTokens);

  // Add fuzzy vocab hits for misspelled query terms
  const searchTerms = new Set(expanded);
  for (const tok of rawTokens) {
    if (tok.length < 5 || STOPWORDS.has(tok) || DOC_FREQ.has(tok)) continue;
    for (const vocab of ALL_VOCAB) {
      if (vocab.length >= 5 && fuzzyMatchToken(tok, vocab, 1)) {
        searchTerms.add(vocab);
      }
    }
  }

  if (searchTerms.size === 0) return null;

  const k1 = 1.4;
  const b = 0.65;
  let bestDoc: IndexedDoc | null = null;
  let bestScore = 0;

  for (const doc of DOC_TERMS) {
    let score = 0;
    let directHits = 0;
    let nonCropHits = 0;
    const cropFolded = doc.entry.crop ? doc.entry.crop.toLowerCase() : null;
    for (const term of searchTerms) {
      const tf = doc.termFreq.get(term) ?? 0;
      if (tf === 0) continue;
      const idf = bm25Idf(term);
      const denom = tf + k1 * (1 - b + b * (doc.length / AVG_DOC_LEN));
      score += idf * ((tf * (k1 + 1)) / denom);
      if (doc.keywordSet.has(term)) {
        directHits += 1;
        if (!cropFolded || term !== cropFolded) {
          nonCropHits += 1;
        }
      }
    }

    if (queryCrop && doc.entry.crop) {
      if (doc.entry.crop.toLowerCase() === queryCrop.toLowerCase()) {
        score *= 1.45;
        score += 1.2;
      } else {
        // Penalize mismatched crop docs strongly so "maize yellow leaves" doesn't return tomato advice
        score *= 0.25;
      }
    }

    // Require at least one substantive non-crop keyword match
    if (directHits >= 1 && nonCropHits >= 1 && score > bestScore) {
      bestScore = score;
      bestDoc = doc;
    }
  }

  if (!bestDoc || bestScore < minScore) {
    return null;
  }

  return { entry: bestDoc.entry, score: bestScore };
}

export function getKnowledgeById(id: string): KnowledgeEntry | null {
  return ENTRIES.find((e) => e.id === id) ?? null;
}

/**
 * Find nearest plausible knowledge topics for noisy/misspelled queries so Kofi
 * can speak selectable options via TTS when confidence is moderate.
 */
export function suggestKnowledgeTopics(
  query: string,
  limit = 3,
): KnowledgeMatch[] {
  const rawTokens = tokenize(query, true);
  if (rawTokens.length === 0) return [];

  const queryCrop = extractCrop(query);
  const expanded = expandTokens(rawTokens);
  const searchTerms = new Set(expanded);

  for (const tok of rawTokens) {
    if (tok.length < 4 || STOPWORDS.has(tok) || DOC_FREQ.has(tok)) continue;
    for (const vocab of ALL_VOCAB) {
      if (vocab.length >= 4 && fuzzyMatchToken(tok, vocab, vocab.length >= 7 ? 2 : 1)) {
        searchTerms.add(vocab);
      }
    }
  }

  const k1 = 1.4;
  const b = 0.65;
  const matches: KnowledgeMatch[] = [];

  for (const doc of DOC_TERMS) {
    let score = 0;
    let hits = 0;
    for (const term of searchTerms) {
      const tf = doc.termFreq.get(term) ?? 0;
      if (tf === 0) continue;
      const idf = bm25Idf(term);
      const denom = tf + k1 * (1 - b + b * (doc.length / AVG_DOC_LEN));
      score += idf * ((tf * (k1 + 1)) / denom);
      if (doc.keywordSet.has(term)) hits += 1;
    }
    if (queryCrop && doc.entry.crop) {
      if (doc.entry.crop.toLowerCase() === queryCrop.toLowerCase()) {
        score *= 1.35;
      } else {
        score *= 0.4;
      }
    }
    if (hits >= 1 && score >= 1.1) {
      matches.push({ entry: doc.entry, score });
    }
  }

  return matches.sort((a, b) => b.score - a.score).slice(0, limit);
}

