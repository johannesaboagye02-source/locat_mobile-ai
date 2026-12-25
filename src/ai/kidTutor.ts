/**
 * Kid-friendly Step-by-Step Guide & Simple Explainer.
 *
 * Breaks complex ideas (science, math, money, farming, technology, safety,
 * everyday life) into tiny, warm, easy-to-follow steps with relatable Ghana /
 * everyday analogies, a mini example, and a fun quick check question.
 *
 * Works both for curated bilingual topics AND dynamically for any custom text
 * or question the user asks!
 */

import { normalizeText, tokenize } from "./nlp.js";
import { summarizeText } from "./summarizer.js";

export interface KidGuide {
  id: string;
  topic: string;
  aliases: string[];
  simpleMeaningEn: string;
  simpleMeaningTw: string;
  analogyEn: string;
  analogyTw: string;
  stepsEn: string[];
  stepsTw: string[];
  exampleEn: string;
  exampleTw: string;
  quizQuestionEn: string;
  quizAnswerEn: string;
  spokenText: string;
  language: string;
}

interface RawKidLesson {
  id: string;
  topic: string;
  aliases: string[];
  simpleMeaningEn: string;
  simpleMeaningTw: string;
  analogyEn: string;
  analogyTw: string;
  stepsEn: string[];
  stepsTw: string[];
  exampleEn: string;
  exampleTw: string;
  quizQuestionEn: string;
  quizAnswerEn: string;
}

const KID_LESSONS: RawKidLesson[] = [
  {
    id: "photosynthesis",
    topic: "Photosynthesis (How Plants Make Food)",
    aliases: ["photosynthesis", "how plants eat", "how plants make food", "green leaves make food", "plant food"],
    simpleMeaningEn: "Photosynthesis is how green plants cook their own food using sunlight, water, and air.",
    simpleMeaningTw: "Photosynthesis yɛ sɛnea nnua a ɛyɛ frɔmfrɔm noara noa wɔn aduane de owia, nsuo, ne mframa yɛ.",
    analogyEn: "Think of a green leaf like a tiny solar-powered kitchen!",
    analogyTw: "Fa no sɛ ahaban biara te sɛ kitchen ketewa bi a owia na ɛsɔ gya wɔ mu!",
    stepsEn: [
      "Step 1: Roots drink water from the soil like using a straw.",
      "Step 2: Leaves breathe in air (called carbon dioxide) through tiny holes.",
      "Step 3: Green leaves catch warm sunlight from the sky.",
      "Step 4: The leaf mixes water, air, and sunlight to make sugar food and breathes out fresh oxygen for us!",
    ],
    stepsTw: [
      "Step 1: Ntini no nom nsuo fi dɔteɛ mu te sɛ straw.",
      "Step 2: Ahaban no home mframa (carbon dioxide) fa ntokuro nketewa mu.",
      "Step 3: Ahaban frɔmfrɔm no kyere owia hann.",
      "Step 4: Ɛde nsuo, mframa, ne owia fra yɛ aduane (sugar), na ɛyi mframa pa (oxygen) ma yɛn!",
    ],
    exampleEn: "A maize plant in sunny weather grows tall and strong because its leaf kitchens are working every day.",
    exampleTw: "Aburo a ɛwɔ owia hann mu no nyini yɛ tenten efisɛ n'ahaban kitchen no yɛ adwuma da biara.",
    quizQuestionEn: "What three things does a plant need to cook its food?",
    quizAnswerEn: "Sunlight, water, and air (carbon dioxide)!",
  },
  {
    id: "fractions",
    topic: "Fractions",
    aliases: ["fraction", "fractions", "half", "quarter", "numerator", "denominator"],
    simpleMeaningEn: "A fraction shows equal parts of one whole thing.",
    simpleMeaningTw: "Fraction kyerɛ adeɛ baako a wɔakyekyɛ mu pɛpɛɛpɛ afã.",
    analogyEn: "Imagine sharing one fresh loaf of sugar bread or one orange equally with your friends!",
    analogyTw: "Fa no sɛ worekyɛ abodoo anaa ankaa baako pɛpɛɛpɛ ama wo nnamfo!",
    stepsEn: [
      "Step 1: Count how many EQUAL pieces you cut the whole thing into. That is the bottom number.",
      "Step 2: Count how many pieces you take or eat. That is the top number.",
      "Step 3: Write the top number over the bottom number, like 1/2 (one out of two) or 1/4 (one out of four).",
      "Step 4: Remember: bigger bottom number means SMALLER pieces!",
    ],
    stepsTw: [
      "Step 1: Kan afã pɛpɛɛpɛ dodoɔ a wotwaa adeɛ no mu. Ɛno ne bottom number.",
      "Step 2: Kan afã dodoɔ a wofaa anaa wodii. Ɛno ne top number.",
      "Step 3: Twerɛ top number wɔ bottom number so, te sɛ 1/2 anaa 1/4.",
      "Step 4: Kae sɛ: sɛ bottom number no yɛ kɛse a, afã no yɛ nketewa!",
    ],
    exampleEn: "If you cut 1 mango into 4 equal slices and eat 1 slice, you ate 1/4 (one quarter) of the mango.",
    exampleTw: "Sɛ wotwa mango baako mu 4 pɛpɛɛpɛ na wodi baako a, woadi 1/4.",
    quizQuestionEn: "If you share 1 orange equally between 2 friends, what fraction does each friend get?",
    quizAnswerEn: "1/2 (one half)!",
  },
  {
    id: "multiplication",
    topic: "Multiplication",
    aliases: ["multiplication", "multiply", "times table", "times tables"],
    simpleMeaningEn: "Multiplication is just fast repeated adding of equal groups.",
    simpleMeaningTw: "Multiplication yɛ sɛ woreka akuo a ɛyɛ pɛ abom ntɛm.",
    analogyEn: "Instead of counting every tomato one by one, you count baskets and multiply!",
    analogyTw: "Sɛ anka wobɛkan ntoosi baako baako no, kan nkenten no na multiply ntɛm!",
    stepsEn: [
      "Step 1: Find how many equal groups you have (for example, 3 baskets).",
      "Step 2: Find how many items are in each group (for example, 4 oranges).",
      "Step 3: Add the group number again and again: 4 + 4 + 4 = 12.",
      "Step 4: Write it short as 3 times 4 equals 12!",
    ],
    stepsTw: [
      "Step 1: Hwɛ akuo dodoɔ a wowɔ (te sɛ nkenten 3).",
      "Step 2: Hwɛ dodoɔ a ɛwɔ kuo biara mu (te sɛ ankaa 4).",
      "Step 3: Ka bom: 4 + 4 + 4 = 12.",
      "Step 4: Twerɛ no tiawa: 3 times 4 = 12!",
    ],
    exampleEn: "5 trays with 10 eggs each gives 5 times 10 = 50 eggs.",
    exampleTw: "Trays 5 a ɛkura nkosua 10 biara yɛ 5 times 10 = 50.",
    quizQuestionEn: "If you have 3 bags with 5 yams in each bag, how many yams in total?",
    quizAnswerEn: "15 yams (3 times 5 = 15)!",
  },
  {
    id: "water_cycle",
    topic: "The Water Cycle (How Rain Happens)",
    aliases: ["water cycle", "how rain happens", "where does rain come from", "evaporation", "condensation", "rain"],
    simpleMeaningEn: "The water cycle is the big circle water takes from rivers and oceans up into clouds and back down as rain.",
    simpleMeaningTw: "Water cycle yɛ sɛnea nsuo kɔ soro kɔyɛ mununkum na ɛsan tɔ ba fam sɛ osutɔ.",
    analogyEn: "Just like steam rises from a warm pot of soup and turns into drops under the lid!",
    analogyTw: "Te sɛ nsutɛn a ɛsɔre fi nkwan a ɛrehurihuri mu kɔyɛ nsuo nsɔe wɔ nkatasoɔ no ase!",
    stepsEn: [
      "Step 1 (Evaporation): Warm sun heats rivers, lakes, and puddles so water turns into invisible air gas and floats up.",
      "Step 2 (Condensation): High in the cool sky, the water gas turns into tiny droplets and hugs together as clouds.",
      "Step 3 (Rain): When clouds get too heavy with drops, the drops fall back down as rain.",
      "Step 4 (Collection): Rain feeds our farms, rivers, and wells, and the circle starts again!",
    ],
    stepsTw: [
      "Step 1 (Evaporation): Owia bɔ nsuo so ma ɛdane mframa kɔ soro.",
      "Step 2 (Condensation): Soro a ɛhɔ yɛ nwunu no, ɛdane nsuo nsɔe bom yɛ mununkum.",
      "Step 3 (Osutɔ): Sɛ mununkum no yɛ duru a, ɛtɔ ba fam sɛ osu.",
      "Step 4 (Collection): Osu no gugu nfuturo ne asubɔnten mu, na ɛsan hyɛ aseɛ bio!",
    ],
    exampleEn: "After a rainy morning, sunny heat dries a puddle by afternoon—that water floated up to help make future clouds.",
    exampleTw: "Sɛ osu tɔ anɔpa na owia bɔ awia a, nsuo no yera — ɛkɔ soro kɔyɛ mununkum.",
    quizQuestionEn: "What heats up water so it floats into the sky?",
    quizAnswerEn: "The sun!",
  },
  {
    id: "electricity",
    topic: "Electricity & Circuits",
    aliases: ["electricity", "electric circuit", "how electricity works", "current", "battery", "light bulb"],
    simpleMeaningEn: "Electricity is tiny invisible energy runners called electrons moving around a closed loop to power lights and phones.",
    simpleMeaningTw: "Electricity yɛ ahoɔden nketewa a ɛtu mmirika fa wire a ɛbɔ kɔntɔnkrɔn mu ma kanea sɔ.",
    analogyEn: "Think of wires like water pipes, a battery like a pump, and a switch like a tap!",
    analogyTw: "Fa no sɛ wires yɛ nsuo pipes, battery yɛ pump, na switch yɛ tap!",
    stepsEn: [
      "Step 1: Start with a power source, like a battery or solar panel.",
      "Step 2: Connect wires in a COMPLETE circle (a closed circuit) from the battery to the bulb and back.",
      "Step 3: Use a switch to open (stop) or close (go) the road for electricity.",
      "Step 4: Safety rule: NEVER touch broken wires, sockets, or wet plugs—tell an adult!",
    ],
    stepsTw: [
      "Step 1: Fa power source te sɛ battery anaa solar panel.",
      "Step 2: Fa wires bɔ kɔntɔnkrɔn (closed circuit) fi battery kɔ kanea ho san ba battery ho.",
      "Step 3: Switch no bue (stop) anaa to (go) kwan no.",
      "Step 4: Ahobammɔ: MMFA wo nsa nka wire a atete anaa plug a afɔ—frɛ panyin!",
    ],
    exampleEn: "When you flip a torch switch ON, the path closes and the bulb lights up right away.",
    exampleTw: "Sɛ wosɔ torch switch a, kwan no to ma kanea no sɔ ntɛm.",
    quizQuestionEn: "Does electricity flow if there is a gap or break in the wire circle?",
    quizAnswerEn: "No! It needs a complete closed circle.",
  },
  {
    id: "solar_energy",
    topic: "Solar Energy",
    aliases: ["solar", "solar energy", "solar panel", "sun power", "how solar works"],
    simpleMeaningEn: "Solar energy is clean power made from bright sunlight.",
    simpleMeaningTw: "Solar energy yɛ ahoɔden pa a yɛnya fi owia hann mu.",
    analogyEn: "Just like plants catch sunlight with leaves, solar panels catch sunlight with flat dark plates!",
    analogyTw: "Sɛnea nnua kyere owia hann no, saa ara na solar panels kyere owia hann de yɛ kanea!",
    stepsEn: [
      "Step 1: Put the solar panel where strong sunlight shines with no shade.",
      "Step 2: Sunlight hits the panel and wakes up tiny energy particles to make electricity.",
      "Step 3: Extra power is saved inside a battery for nighttime.",
      "Step 4: At night, the battery powers lights, radios, or water pumps!",
    ],
    stepsTw: [
      "Step 1: Fa solar panel si baabi a owia bɔ yie a sunsuma nni hɔ.",
      "Step 2: Owia hann bɔ panel no so ma ɛyɛ electricity.",
      "Step 3: Ɛkora ahoɔden no bi wɔ battery mu ma anadwo.",
      "Step 4: Anadwo no, battery no ma kanea ne radio yɛ adwuma!",
    ],
    exampleEn: "A solar farm water pump runs during sunny hours with zero petrol!",
    exampleTw: "Solar pump de owia twetwe nsuo a ɛnhia petrol!",
    quizQuestionEn: "Where do we keep solar electricity to use at night?",
    quizAnswerEn: "Inside a battery!",
  },
  {
    id: "how_ai_works",
    topic: "How AI (Artificial Intelligence) Works",
    aliases: ["artificial intelligence", "how ai works", "what is ai", "machine learning", "smart computer"],
    simpleMeaningEn: "AI is a clever computer program trained to spot patterns, solve steps, and help people answer questions or read things.",
    simpleMeaningTw: "AI yɛ computer adwuma a ɛsua nsɛm sɛnea ɛte, di anammɔn, na ɛboa nnipa ma wɔbua nsɛm.",
    analogyEn: "It is like a super-fast helper notebook that learned from many examples so it can sort clues quickly.",
    analogyTw: "Ɛte sɛ notebook boafoɔ a ɔyɛ ntɛm paa a wasua nhwɛsoɔ pii.",
    stepsEn: [
      "Step 1 (Listen): First, the AI reads your words, screen, or question.",
      "Step 2 (Match Patterns): Next, it compares clues against what it already learned or remembered.",
      "Step 3 (Decide): It picks the best answer or action—and asks you if it is not sure!",
      "Step 4 (Check): Always double-check big answers with a teacher, parent, or trusted source.",
    ],
    stepsTw: [
      "Step 1 (Tie): AI kenkan wo nsɛm anaa wo screen.",
      "Step 2 (Toto ho): Ɛhwehwɛ sɛnea nsɛm no ne deɛ ɛnim hyia.",
      "Step 3 (Si gyinae): Ɛyi mmuae pa — sɛ ɛnni awerɛhyɛm a ɛbisa wo!",
      "Step 4 (Hwɛ mu): Fa nsɛm akɛseɛ kɔbisa wo kyerɛkyerɛni anaa wo awofoɔ nso.",
    ],
    exampleEn: "When you misspell 'tomat', Kofi checks similar words and asks if you meant Tomato!",
    exampleTw: "Sɛ wotwerɛ 'tomat' bɔne a, Kofi hwehwɛ deɛ ɛbɛn no na ɔbisa wo sɛ Tomato anaa!",
    quizQuestionEn: "Should you still double-check important answers from an AI?",
    quizAnswerEn: "Yes! Always verify important facts with trusted people or sources.",
  },
  {
    id: "internet_safety",
    topic: "Internet & Phone Safety",
    aliases: ["internet safety", "online safety", "scam", "momo safety", "safe online", "cyber safety", "password"],
    simpleMeaningEn: "Internet safety means keeping your secrets, photos, and money safe when using a phone or computer.",
    simpleMeaningTw: "Internet ahobammɔ kyerɛ sɛ wobɛkora wo ahintasɛm, mfonini, ne wo sika so yie wɔ phone so.",
    analogyEn: "Treat your password and PIN like the key to your house—never hand it to strangers!",
    analogyTw: "Fa wo password ne PIN te sɛ wo fie safee—mmfa mma ɔhɔhoɔ da!",
    stepsEn: [
      "Step 1: Keep passwords, MoMo PINs, and home address private.",
      "Step 2: Do NOT tap strange links promising 'free prizes' or 'easy money'.",
      "Step 3: Never chat with or send photos to strangers online.",
      "Step 4: If a message feels scary or weird, STOP and show a trusted adult.",
    ],
    stepsTw: [
      "Step 1: Fa wo password, MoMo PIN, ne wo fie address sie.",
      "Step 2: Mmia links a ɛse 'free prize' anaa 'easy money' so.",
      "Step 3: Mmfa wo mfonini anaa wo nsɛm mma ahɔhoɔ wɔ online.",
      "Step 4: Sɛ message bi yɛ wo hu a, GYAE na kyerɛ panyin a wowɔ ne mu gyidi.",
    ],
    exampleEn: "If someone calls saying 'read me your code to get a prize', hang up and tell a parent.",
    exampleTw: "Sɛ obi frɛ sɛ 'kenkan code no ma me', to phone no mu na ka kyerɛ wo awofoɔ.",
    quizQuestionEn: "Who should you share your MoMo PIN or password with?",
    quizAnswerEn: "No strangers! Keep PINs private and only ask a trusted parent/guardian for help.",
  },
  {
    id: "savings_profit",
    topic: "Savings & Profit",
    aliases: ["profit", "savings", "saving money", "budget", "how money works", "business for kids"],
    simpleMeaningEn: "Profit is the extra money left after you pay all costs. Savings is money you keep safe for later.",
    simpleMeaningTw: "Profit (mfasoɔ) ne sika a ɛka sɛ wotua wo ka nyinaa wie a. Savings ne sika a wosie ma daakye.",
    analogyEn: "Like planting a seed today so you have a bigger harvest tomorrow!",
    analogyTw: "Te sɛ dua a wodua nnɛ na daakye woanya nnɔbae pii!",
    stepsEn: [
      "Step 1 (Money In): Write down how much money you earned from selling.",
      "Step 2 (Money Out): Subtract what you spent to make or buy the items.",
      "Step 3 (Profit): What is left over is your profit!",
      "Step 4 (Save): Put a piece of your profit in a safe box or savings account before spending.",
    ],
    stepsTw: [
      "Step 1 (Sika Ba): Twerɛ sika a wonyae wɔ tɔn mu.",
      "Step 2 (Sika Kɔ): Yi sika a wosɛee de yɛɛ adwuma no fi mu.",
      "Step 3 (Mfasoɔ): Deɛ ɛka no ne wo profit!",
      "Step 4 (Sie): Yi bi sie ansa na woadidi anaa woatɔ nneɛma.",
    ],
    exampleEn: "If you spend 20 cedis making drinks and sell them for 35 cedis, your profit is 15 cedis!",
    exampleTw: "Sɛ wosɛe cedis 20 yɛ drinks na wotɔn cedis 35 a, wo profit yɛ cedis 15!",
    quizQuestionEn: "If you sell for 50 cedis and your costs were 30 cedis, what is your profit?",
    quizAnswerEn: "20 cedis!",
  },
  {
    id: "germs_hygiene",
    topic: "Germs & Handwashing",
    aliases: ["germs", "bacteria", "handwashing", "why wash hands", "hygiene", "how germs spread"],
    simpleMeaningEn: "Germs are super tiny living things you cannot see without a microscope, and some can make you sick.",
    simpleMeaningTw: "Mmoawa (germs) yɛ nketewa paa a aniwa nhunu wɔn, na ebi ma obi yare.",
    analogyEn: "Think of soap bubbles like tiny superheroes that trap germs and wash them down the drain!",
    analogyTw: "Fa samina ahuru te sɛ asraafoɔ nketewa a wɔkyere mmoawa hohoro wɔn kɔ!",
    stepsEn: [
      "Step 1: Wet your hands with clean running water.",
      "Step 2: Rub soap everywhere—palms, backs, between fingers, and under nails.",
      "Step 3: Scrub for 20 seconds (sing 'Happy Birthday' twice!).",
      "Step 4: Rinse cleanly and dry with a clean towel or air.",
    ],
    stepsTw: [
      "Step 1: Fa nsuo pa fɔ wo nsa.",
      "Step 2: Fa samina twitwi wo nsayam, wo nsa akyi, ne nsateaa ntam.",
      "Step 3: Twitwi no bɛyɛ seconds 20.",
      "Step 4: Hohoro no yie na pepa ma ɛwo.",
    ],
    exampleEn: "Washing hands before eating and after the toilet stops tummy aches!",
    exampleTw: "Nsa hohoro ansa na woadidi ne tiafi akyi si yafunu yareɛ ano!",
    quizQuestionEn: "How many seconds should you scrub your hands with soap?",
    quizAnswerEn: "20 seconds!",
  },
  {
    id: "soil_compost",
    topic: "Soil & Compost",
    aliases: ["compost", "how soil works", "soil for kids", "organic manure", "worms in soil"],
    simpleMeaningEn: "Compost is rich dark plant food made by turning dry leaves, peels, and scraps back into soft soil.",
    simpleMeaningTw: "Compost yɛ nnɔbae aduane pa a wɔde ahaban a awo ne aduane ntotoe yɛ ma dɔteɛ yɛ yie.",
    analogyEn: "Nature's own recycling bin—earthworms and tiny helpers turn kitchen scraps into black gold!",
    analogyTw: "Te sɛ abɔdeɛ recycle box—nsonsono nketewa ma aduane ntotoe dane dɔteɛ pa!",
    stepsEn: [
      "Step 1: Collect brown dry leaves and green fruit/vegetable peels (NO plastic or glass!).",
      "Step 2: Layer them in a shaded pile or pit and sprinkle a little water.",
      "Step 3: Mix the pile every week so fresh air gets inside.",
      "Step 4: After 2 to 3 months, it turns into cool, earthy-smelling dark soil for your plants!",
    ],
    stepsTw: [
      "Step 1: Boaboa ahaban a awo ne nnuaba hono ano (MMFA plastic nka ho!).",
      "Step 2: Hyehyɛ no sum ase na petepete nsuo kakra gu so.",
      "Step 3: Dane no dapɛn biara ma mframa nkɔ mu.",
      "Step 4: Abosome 2 kɔsi 3 akyi no, ɛdane dɔteɛ tuntum pa ma wo nnua!",
    ],
    exampleEn: "Tomato plants fed with compost stay green longer and hold water better.",
    exampleTw: "Ntoosi a wonya compost kora nsuo yie na ɛyɛ frɔmfrɔm kyɛ.",
    quizQuestionEn: "Should you put plastic bags inside a compost pile?",
    quizAnswerEn: "No! Only natural plant materials, peels, and dry leaves.",
  },
  {
    id: "gravity",
    topic: "Gravity",
    aliases: ["gravity", "why things fall", "why do we stay on earth"],
    simpleMeaningEn: "Gravity is the invisible pulling force of Earth that keeps your feet on the ground and makes dropped balls fall down.",
    simpleMeaningTw: "Gravity yɛ ahoɔden a asase de twetwe nneɛma ba fam na ɛma yɛgyina asase so.",
    analogyEn: "Like an invisible giant magnet inside Earth that gently pulls everything toward the ground!",
    analogyTw: "Te sɛ magnet kɛseɛ bi a ɛwɔ asase mu a aniwa nhunu na ɛtwetwe biribiara ba fam!",
    stepsEn: [
      "Step 1: Drop a pencil or ball gently—notice it falls straight DOWN, never up.",
      "Step 2: Earth is huge, so its pull (gravity) holds water, air, trees, and us right here.",
      "Step 3: Jump up—gravity slows you down and pulls you softly back to the floor.",
      "Step 4: On the Moon (which is smaller), gravity is weaker so astronauts bounce high!",
    ],
    stepsTw: [
      "Step 1: Gyae ball ma ɛnkɔ—hwɛ sɛ ɛtɔ ba FAM, ɛnkɔ soro.",
      "Step 2: Asase so yɛ kɛse enti ne gravity no kura nsuo, nnua, ne yɛn.",
      "Step 3: Huru kɔ soro—gravity bɛtwe wo asan aba fam.",
      "Step 4: Ɔsrane so deɛ, gravity sua enti astronauts huru kɔ soro paa!",
    ],
    exampleEn: "When a ripe mango snaps from a branch, gravity brings it straight down to the ground.",
    exampleTw: "Sɛ mango a abere pae fi dua so a, gravity twe no ba fam.",
    quizQuestionEn: "Why do astronauts bounce higher on the Moon than on Earth?",
    quizAnswerEn: "Because the Moon is smaller and has weaker gravity!",
  },
  {
    id: "ghana_regions",
    topic: "Ghana Geography & Regions",
    aliases: ["ghana regions", "ghana geography", "capital of ghana", "map of ghana", "cities in ghana"],
    simpleMeaningEn: "Ghana is in West Africa and has 16 regions, with Accra as the capital city by the Atlantic Ocean.",
    simpleMeaningTw: "Ghana wɔ West Africa na ɛwɔ regions 16; Accra ne ahenkuro a ɛbɛn po no.",
    analogyEn: "Think of Ghana like one big family house with 16 cozy rooms — each region has special food, language, and music!",
    analogyTw: "Fa Ghana te sɛ fie kɛseɛ bi a ɛwɔ adan 16 — region biara wɔ n'aduane, ne kasa, ne ne nnwom!",
    stepsEn: [
      "Step 1 (Capital): Accra is the capital city on the south coast.",
      "Step 2 (Forest & Farming Belt): Ashanti (Kumasi), Bono (Sunyani), and Eastern regions grow lots of cocoa, plantain, and maize.",
      "Step 3 (Northern Belt): Tamale, Bolgatanga, and Wa are sunny savanna regions known for yam, groundnuts, millet, and Shea butter.",
      "Step 4 (Lake Volta): One of the biggest man-made lakes in the world helps give Ghana hydroelectricity and fish!",
    ],
    stepsTw: [
      "Step 1 (Ahenkuro): Accra ne Ghana ahenkuro wɔ mpoano.",
      "Step 2 (Kwaeɛ mu): Ashanti (Kumasi), Bono, ne Eastern dua kookoo, bɔɔdeɛ, ne aburo pii.",
      "Step 3 (Atifi): Tamale, Bolgatanga, ne Wa dua bayerɛ, nkateɛ, ne shea.",
      "Step 4 (Lake Volta): Ɛyɛ atare akɛseɛ mu baako wɔ wiase a ɛma yɛn kanea ne mpataa!",
    ],
    exampleEn: "Kumasi in Ashanti Region is famous for Kejetia Market and rich cocoa farms nearby.",
    exampleTw: "Kumasi wɔ Ashanti Region no agye din wɔ Kejetia Market ne kookoo afuo ho.",
    quizQuestionEn: "How many regions does Ghana have, and what is the capital city?",
    quizAnswerEn: "16 regions, and the capital city is Accra!",
  },
  {
    id: "reading_phonics",
    topic: "Reading & Phonics",
    aliases: ["reading", "phonics", "how to read", "sound out words", "vowels", "spelling for kids"],
    simpleMeaningEn: "Reading works by turning letters into sounds and blending the sounds together into real words.",
    simpleMeaningTw: "Akenkan kyerɛ sɛ wodan nkyerɛwdeɛ yɛ nnyegyeɛ na woka bom yɛ nsɛm.",
    analogyEn: "Each letter is like a train car carrying a sound — link them together and the word rolls right off your tongue!",
    analogyTw: "Nkyerɛwdeɛ biara te sɛ keteke car a ɛkura nnyegyeɛ — ka wɔn bom na asɛm no ba!",
    stepsEn: [
      "Step 1: Learn the 5 vowels (A, E, I, O, U) — almost every word needs one!",
      "Step 2: Say the sound of each letter slowly: C-A-T becomes 'kuh - ah - tuh'.",
      "Step 3: Slide the sounds together fast: 'kuh-ah-tuh' -> CAT!",
      "Step 4: Read one short sentence aloud every day and clap for new words you learn.",
    ],
    stepsTw: [
      "Step 1: Sua vowels 5 (A, E, I, O, U) — asɛm biara hia baako!",
      "Step 2: Ka nkyerɛwdeɛ biara nnyegyeɛ brɛoo: C-A-T.",
      "Step 3: Ka nnyegyeɛ no bom ntɛm -> CAT!",
      "Step 4: Kenkan kasamufa tiawa baako da biara na di ahurusi!",
    ],
    exampleEn: "Sound out M-A-P: 'mmm - ah - puh' -> MAP!",
    exampleTw: "Ka M-A-P brɛoo -> MAP!",
    quizQuestionEn: "What are the five vowels in the English alphabet?",
    quizAnswerEn: "A, E, I, O, and U!",
  },
  {
    id: "healthy_food",
    topic: "Healthy Food & Nutrition",
    aliases: ["nutrition", "healthy food", "balanced diet", "vitamins", "protein", "food groups"],
    simpleMeaningEn: "A balanced diet gives your body energy to play, protein to grow tall, and vitamins to fight sickness.",
    simpleMeaningTw: "Aduane pa ma wo nipadua ahoɔden, ma wonyini, na ɛbɔ wo ho ban fi yareɛ ho.",
    analogyEn: "Your body is like a race car — good food is clean fuel and strong building blocks!",
    analogyTw: "Wo nipadua te sɛ kar pa — aduane pa ne petrol ne dadeɛ a ɛma ɛyɛ den!",
    stepsEn: [
      "Step 1 (Energy Foods): Yam, plantain, banku, maize, and rice give power to run and study.",
      "Step 2 (Body-Building Protein): Beans, groundnuts, eggs, fish, and chicken build strong muscles.",
      "Step 3 (Protective Fruits & Veggies): Oranges, mangoes, tomatoes, and kontomire fight germs!",
      "Step 4 (Clean Water): Drink plenty of clean water every day instead of sugary fizzy drinks.",
    ],
    stepsTw: [
      "Step 1 (Ahoɔden): Bayerɛ, bɔɔdeɛ, banku, aburo, ne ɛmo ma ahoɔden.",
      "Step 2 (Protein): Adua, nkateɛ, nkosua, ne mpataa ma wo ntini yɛ den.",
      "Step 3 (Nnuaba ne Ahaban): Ankaa, mango, ntoosi, ne kontomire bɔ wo ho ban fi yareɛ ho!",
      "Step 4 (Nsuo pa): Nom nsuo pa pii da biara!",
    ],
    exampleEn: "Waakye with beans, egg, and fresh tomato stew gives energy, protein, and vitamins in one plate!",
    exampleTw: "Waakye a adua, kosua, ne ntoosi stew ka ho yɛ aduane pa paa!",
    quizQuestionEn: "Name one food that gives you protein to grow strong muscles.",
    quizAnswerEn: "Beans, groundnuts, eggs, fish, or chicken!",
  },
  {
    id: "telling_time",
    topic: "Time & Clocks",
    aliases: ["telling time", "clock", "hours and minutes", "how to read a clock", "minutes"],
    simpleMeaningEn: "A clock has two main hands: the short hand counts hours, and the long hand counts minutes.",
    simpleMeaningTw: "Clock wɔ nsa mmienu: nsa tiawa no kan hours, na nsa tenten no kan minutes.",
    analogyEn: "Think of the short hand as a slow tortoise (hours) and the long hand as a fast hare (minutes)!",
    analogyTw: "Fa nsa tiawa no te sɛ awuru (brɛoo = hours) na nsa tenten no te sɛ adanko (ntɛm = minutes)!",
    stepsEn: [
      "Step 1: Look at the SHORT hand first — it tells you the hour (like 3).",
      "Step 2: Look at the LONG hand next — count by 5s around the numbers (1=5, 2=10, 3=15, 6=30).",
      "Step 3: When the long hand points straight up at 12, say 'o'clock' (like 3:00).",
      "Step 4: Remember: 60 minutes make 1 hour, and 24 hours make 1 full day!",
    ],
    stepsTw: [
      "Step 1: Hwɛ nsa TIAWA no kan — ɛno ne hour no.",
      "Step 2: Hwɛ nsa TENTEN no — kan wɔ 5 mu (1=5, 2=10, 3=15, 6=30).",
      "Step 3: Sɛ nsa tenten no kyerɛ 12 pɛpɛɛpɛ a, ka sɛ 'o'clock'.",
      "Step 4: Kae: minutes 60 yɛ hour 1, na hours 24 yɛ da 1!",
    ],
    exampleEn: "Short hand on 7 and long hand on 6 means 7:30 (half past seven).",
    exampleTw: "Sɛ nsa tiawa wɔ 7 na tenten wɔ 6 a, ɛyɛ 7:30.",
    quizQuestionEn: "How many minutes are in one full hour?",
    quizAnswerEn: "60 minutes!",
  },
  {
    id: "coding_basics",
    topic: "Simple Coding (Steps, If/Then, Loops)",
    aliases: ["coding", "programming", "how code works", "algorithm", "if then", "loops"],
    simpleMeaningEn: "Coding is writing super clear step-by-step instructions for a computer to follow.",
    simpleMeaningTw: "Coding yɛ sɛ worekyerɛ computer anammɔn pɛpɛɛpɛ a ɛsɛ sɛ ɛdi akyi.",
    analogyEn: "Just like a recipe for cooking jollof rice — if you skip a step or mix the order, it tastes funny!",
    analogyTw: "Te sɛ sɛnea wonoa jollof rice — sɛ wotu anammɔn bi gu a, ɛnnyɛ yie!",
    stepsEn: [
      "Step 1 (Sequence): Put instructions in exact order: 1, 2, 3.",
      "Step 2 (If / Then Choice): Teach rules like 'IF it is raining, THEN take an umbrella.'",
      "Step 3 (Loop): Repeat an action without retyping: 'Water all 5 rows of tomatoes.'",
      "Step 4 (Debug): If something breaks, calmly hunt for the tiny mistake and fix it!",
    ],
    stepsTw: [
      "Step 1 (Sequence): Hyehyɛ anammɔn no pɛpɛɛpɛ: 1, 2, 3.",
      "Step 2 (If / Then): Ka sɛ: 'SƐ osu retɔ a, FA kyiniɛ.'",
      "Step 3 (Loop): San yɛ adeɛ koro no bio: 'Gu nsuo wɔ ntoosi rows 5 nyinaa so.'",
      "Step 4 (Debug): Sɛ mfomsoɔ ba a, hwehwɛ baabi a ɛfom na siesie no!",
    ],
    exampleEn: "IF the lamp switch is ON, THEN turn light ON — that is real code logic!",
    exampleTw: "SƐ kanea switch wɔ ON a, THEN sɔ kanea — ɛno ne coding!",
    quizQuestionEn: "What do we call fixing a mistake inside computer instructions?",
    quizAnswerEn: "Debugging!",
  },
  {
    id: "feelings_respect",
    topic: "Kindness, Feelings & Respect",
    aliases: ["feelings", "respect", "kindness", "manners", "emotions", "polite words", "bullying"],
    simpleMeaningEn: "Kindness and respect mean treating yourself and other people gently with polite words and listening ears.",
    simpleMeaningTw: "Ayamyie ne obuo kyerɛ sɛ wobɛfa kasa pa ne aso a ɛtie de ne obiara abɔ.",
    analogyEn: "Your words are like seeds — kind words plant smiles, while harsh words hurt hearts.",
    analogyTw: "Wo nsɛm te sɛ aba — kasa pa dua anigyeɛ, na kasa bɔne pira akoma.",
    stepsEn: [
      "Step 1: Use magic polite words: Please (Mesrɛ wo), Thank you (Medaase), and Sorry (Mepa wo kyɛw).",
      "Step 2: Notice your feelings: angry, sad, scared, or happy are all okay to talk about.",
      "Step 3: If you feel upset, take 3 slow deep breaths before speaking.",
      "Step 4: If someone bullies you or makes you unsafe, walk away and tell a trusted adult.",
    ],
    stepsTw: [
      "Step 1: Fa kasa pa di dwuma: Mesrɛ wo, Medaase, ne Mepa wo kyɛw.",
      "Step 2: Hunu sɛnea wote nka: abufuo, awerɛhoɔ, anigyeɛ — ka kyerɛ panyin.",
      "Step 3: Sɛ wo bo fu a, home mframa mmiɛnsa brɛoo ansa na woakasa.",
      "Step 4: Sɛ obi tan wo ani a, tu anammɔn kɔ na ka kyerɛ wo awofoɔ anaa kyerɛkyerɛni!",
    ],
    exampleEn: "Saying 'Please may I borrow your pencil? Thank you!' builds good friendships.",
    exampleTw: "'Mesrɛ wo, mewɔ wo pencil ho hia kakra? Medaase!' ma adamfofa yɛ dɛ.",
    quizQuestionEn: "What is one calm thing you can do before speaking when you feel angry?",
    quizAnswerEn: "Take 3 slow deep breaths!",
  },
];

export type KidAgeBand = "5-7" | "8-10" | "11-14";

export interface KidProgress {
  completedTopics: string[];
  stars: number;
  quizzesAttempted: number;
  quizzesCorrect: number;
  streak: number;
  ageBand: KidAgeBand;
}

export class KidProgressStore {
  private readonly store = new Map<string, KidProgress>();
  private onChange?: () => void;

  setOnChange(cb: () => void): void {
    this.onChange = cb;
  }

  exportState(): Record<string, unknown> {
    const out: Record<string, KidProgress> = {};
    for (const [sid, p] of this.store.entries()) out[sid] = p;
    return out;
  }

  importState(raw?: Record<string, unknown>): void {
    if (!raw) return;
    for (const [sid, val] of Object.entries(raw)) {
      if (val && typeof val === "object" && !Array.isArray(val)) {
        const obj = val as Partial<KidProgress>;
        this.store.set(sid, {
          completedTopics: Array.isArray(obj.completedTopics) ? obj.completedTopics : [],
          stars: typeof obj.stars === "number" ? obj.stars : 0,
          quizzesAttempted: typeof obj.quizzesAttempted === "number" ? obj.quizzesAttempted : 0,
          quizzesCorrect: typeof obj.quizzesCorrect === "number" ? obj.quizzesCorrect : 0,
          streak: typeof obj.streak === "number" ? obj.streak : 0,
          ageBand:
            obj.ageBand === "5-7" || obj.ageBand === "8-10" || obj.ageBand === "11-14"
              ? obj.ageBand
              : "8-10",
        });
      }
    }
  }

  get(sessionId: string): KidProgress {
    let p = this.store.get(sessionId);
    if (!p) {
      p = {
        completedTopics: [],
        stars: 0,
        quizzesAttempted: 0,
        quizzesCorrect: 0,
        streak: 0,
        ageBand: "8-10",
      };
      this.store.set(sessionId, p);
    }
    return p;
  }

  clearSession(sessionId: string): void {
    this.store.delete(sessionId);
    this.onChange?.();
  }

  recordLesson(sessionId: string, topic: string, ageBand?: KidAgeBand): KidProgress {
    const p = this.get(sessionId);
    if (ageBand) p.ageBand = ageBand;
    if (!p.completedTopics.includes(topic)) {
      p.completedTopics.push(topic);
      p.stars += 1;
    }
    this.onChange?.();
    return { ...p, completedTopics: [...p.completedTopics] };
  }

  recordQuizAttempt(sessionId: string, correct: boolean): KidProgress {
    const p = this.get(sessionId);
    p.quizzesAttempted += 1;
    if (correct) {
      p.quizzesCorrect += 1;
      p.streak += 1;
      p.stars += 2;
    } else {
      p.streak = 0;
    }
    this.onChange?.();
    return { ...p, completedTopics: [...p.completedTopics] };
  }
}

export function detectKidAgeBand(text: string, savedAge?: number): KidAgeBand {
  const m = text.match(/\b(\d{1,2})\s*[- ]?\s*years?\s*[- ]?\s*old\b|\bage\s+(\d{1,2})\b|\blike i(?:'m| am)\s+(\d{1,2})\b/i);
  const age = m ? Number.parseInt(m[1] || m[2] || m[3], 10) : savedAge;
  if (age && age <= 7) return "5-7";
  if (age && age >= 11) return "11-14";
  return "8-10";
}

export function gradeKidQuizAnswer(
  topicOrQuery: string,
  userAnswer: string,
  language = "en-GH",
): { correct: boolean; feedback: string; expectedAnswer: string; hint: string } {
  const guide = buildKidGuide(topicOrQuery, language);
  const expected = guide.quizAnswerEn;
  const isTwi = language === "tw";
  const ansTokens = new Set(
    tokenize(userAnswer, true).filter((t) => t.length >= 2 && !["the", "and", "is", "are", "because", "it", "for", "a", "an", "in", "on", "to", "of"].includes(t)),
  );
  const expTokens = tokenize(expected, true).filter(
    (t) => t.length >= 2 && !["the", "and", "is", "are", "because", "it", "for", "a", "an", "in", "on", "to", "of", "or", "your"].includes(t),
  );

  // Match synonyms/keywords generously for young learners
  let hits = 0;
  for (const et of expTokens) {
    if (ansTokens.has(et)) hits += 1;
    else if (et.length >= 4) {
      for (const at of ansTokens) {
        if (at.includes(et) || et.includes(at)) {
          hits += 1;
          break;
        }
      }
    }
  }
  const threshold = expTokens.length <= 2 ? 1 : Math.max(1, Math.ceil(expTokens.length * 0.4));
  const correct = hits >= threshold;
  const hint = guide.analogyEn;
  const feedback = correct
    ? isTwi
      ? `Ayekoo! Woabɔ mmɔden paa! +2 stars! Mmuae no yɛ: ${expected}`
      : `Awesome job! That is right! You earned 2 stars! Full answer: ${expected}`
    : isTwi
      ? `Mma wo werɛ nnho, wobɛn no! Hint: ${hint} San bɔ mmɔden bio anaa ka sɛ 'show answer'.`
      : `Nice try — you are close! Hint: ${hint} Try again or say 'show answer'.`;

  return { correct, feedback, expectedAnswer: expected, hint };
}

function matchKidLesson(text: string): RawKidLesson | null {
  const folded = normalizeText(text, true);
  let best: RawKidLesson | null = null;
  let bestScore = 0;

  for (const lesson of KID_LESSONS) {
    let score = 0;
    for (const alias of lesson.aliases) {
      if (folded.includes(normalizeText(alias, true))) {
        score += alias.split(/\s+/).length >= 2 ? 3.5 : 2.2;
      }
    }
    if (score === 0) {
      const qTokens = new Set(tokenize(text, true));
      const tTokens = tokenize(`${lesson.topic} ${lesson.aliases.join(" ")}`, true);
      for (const t of tTokens) {
        if (t.length >= 4 && qTokens.has(t)) score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = lesson;
    }
  }
  return bestScore >= 1.5 ? best : null;
}

export function isKidExplainRequest(text: string): boolean {
  const folded = normalizeText(text, true);
  return /\b(?:for (?:(?:a|an|my) )?(?:\d+[- ]year[- ]old )?(?:kid|kids|child|children|son|daughter|ward|beginner)|like i(?:'m| am) (?:(?:a|an) )?(?:\d+|kid|child|five|six|seven|eight|nine|ten)|explain (?:.+ )?(?:simply|easily|step by step)|step by step(?: guide)?|make (?:this|it|.+) (?:simple|easy)|teach (?:(?:a|an|my) )?(?:kid|child)|simple explanation|eli5|kyere mmofra|kyerɛ mmofra|mmofra)\b/i.test(
    folded,
  );
}

/**
 * Strip framing words like "explain photosynthesis to my 8 year old kid" -> "photosynthesis".
 */
function extractKidTopic(text: string): string {
  return text
    .replace(/^(?:please\s+|can you\s+|could you\s+)?(?:explain|teach|give (?:me )?a step[- ]by[- ]step guide (?:for|to|on)|break down|simplify|make simple|kyerɛ mmofra)\s+/i, "")
    .replace(/\s+(?:for|to)\s+(?:a|my)?\s*(?:\d+[- ]year[- ]old\s*)?(?:kid|kids|child|children|son|daughter|ward|beginner).*$/i, "")
    .replace(/\s+like i(?:'m| am)\s+(?:a\s+)?(?:\d+|kid|child|five|six|seven|eight|nine|ten).*$/i, "")
    .replace(/\s+(?:step by step|simply|easily|in simple words|easy way)\s*$/i, "")
    .replace(/[?.!]+$/, "")
    .trim();
}

export function buildKidGuide(
  rawInput: string,
  language = "en-GH",
): KidGuide {
  const isTwi = language === "tw";
  const matched = matchKidLesson(rawInput);

  if (matched) {
    const meaning = isTwi ? matched.simpleMeaningTw : matched.simpleMeaningEn;
    const analogy = isTwi ? matched.analogyTw : matched.analogyEn;
    const steps = isTwi ? matched.stepsTw : matched.stepsEn;
    const example = isTwi ? matched.exampleTw : matched.exampleEn;
    const spokenText = isTwi
      ? `Yoo, momma yɛnsua ${matched.topic} nkakrankakra! ${meaning} ${analogy} ${steps.join(" ")} Nhwɛsoɔ: ${example} Quick check: ${matched.quizQuestionEn}`
      : `Let's learn ${matched.topic} step by step! ${meaning} ${analogy} ${steps.join(" ")} Example: ${example} Quick quiz for you: ${matched.quizQuestionEn}`;
    return {
      ...matched,
      spokenText,
      language,
    };
  }

  // Dynamic fallback: turn ANY passage or custom topic into a clean step-by-step kid guide
  const topicText = extractKidTopic(rawInput) || rawInput.trim();
  const isLongPassage = topicText.split(/\s+/).length >= 18;

  if (isLongPassage) {
    const simplified = summarizeText(topicText, "kid", 4);
    const steps =
      simplified.keyPoints.length > 0
        ? simplified.keyPoints.map((p, i) => `Step ${i + 1}: ${p}`)
        : [`Step 1: ${topicText}`];
    const spokenText = isTwi
      ? `Yoo, momma yɛnte wei ase nkakrankakra! ${steps.join(" ")} Sɛ wopɛ sɛ menkyerɛ mu bio a, bisa me 'example' anaa 'quiz me'.`
      : `Let's make this super easy! ${steps.join(" ")} Ask me anytime if you want a smaller step or to review it again!`;
    return {
      id: "custom_passage",
      topic: topicText.slice(0, 60),
      aliases: [],
      simpleMeaningEn: simplified.keyPoints[0] || topicText,
      simpleMeaningTw: simplified.keyPoints[0] || topicText,
      analogyEn: "Break a big message into small steps—one small piece at a time is easy to understand.",
      analogyTw: "Kyekyɛ nsɛm akɛseɛ mu nketenkete—baako baako ma aseɛ te yɛ mmerɛ.",
      stepsEn: steps,
      stepsTw: steps,
      exampleEn: simplified.actionItems[0] || "Read Step 1 out loud, then try Step 2.",
      exampleTw: simplified.actionItems[0] || "Kenkan Step 1, na fa Step 2 di akyi.",
      quizQuestionEn: "Can you say Step 1 back in your own words?",
      quizAnswerEn: simplified.keyPoints[0] || "Great job trying!",
      spokenText,
      language,
    };
  }

  const stepsEn = [
    `Step 1 (Name it): Start by saying what "${topicText}" does in one short sentence.`,
    `Step 2 (Picture it): Imagine something everyday from home or school that works like "${topicText}".`,
    `Step 3 (Break it down): Split "${topicText}" into Beginning, Middle, and End.`,
    `Step 4 (Teach it back): Tell a friend or parent how "${topicText}" works—when you can teach it, you really know it!`,
  ];
  const stepsTw = [
    `Step 1 (Din): Ka deɛ "${topicText}" yɛ wɔ kasamufa tiawa baako mu.`,
    `Step 2 (Mfonini): Fa biribi a ɛwɔ fie anaa sukuu a ɛte sɛ "${topicText}" yɛ nhwɛsoɔ.`,
    `Step 3 (Kyekyɛ mu): Kyekyɛ "${topicText}" mu Mfitiaseɛ, Mfinimfini, ne Awieeɛ.`,
    `Step 4 (Kyerɛ obi): Kyerɛ wo damfo anaa wo panyin deɛ woasua no!`,
  ];

  const spokenText = isTwi
    ? `Mennya nni lesson a wɔatwerɛ deda ma "${topicText}", nanso hwɛ kwan mmerɛ a yɛde bɛsua: ${(stepsTw).join(" ")} Wobɛtumi nso de notes anaa nsɛm no bi aba ha na makyekyɛ mu nketenkete ama wo!`
    : `I do not have a built-in story lesson for "${topicText}" yet, so here is a simple 4-step way to learn it fast: ${stepsEn.join(" ")} You can also paste any paragraph about ${topicText} and I will turn it into easy kid-friendly steps!`;

  return {
    id: "dynamic_topic",
    topic: topicText,
    aliases: [],
    simpleMeaningEn: `Here is how to understand "${topicText}" one easy step at a time.`,
    simpleMeaningTw: `Sɛnea wobɛte "${topicText}" ase nkakrankakra nie.`,
    analogyEn: "Big ideas are just small puzzle pieces put together.",
    analogyTw: "Nsɛm akɛseɛ yɛ afã nketewa a wɔaka abom.",
    stepsEn,
    stepsTw,
    exampleEn: `Try pasting a short sentence about ${topicText} so I can simplify every part for you!`,
    exampleTw: `Fa kasamufa tiawa a ɛfa ${topicText} ho bra na menkyekyɛ mu mma wo!`,
    quizQuestionEn: `What is one thing you already know about ${topicText}?`,
    quizAnswerEn: "Awesome! Now build the next small step from that clue.",
    spokenText,
    language,
  };
}

export function listKidTopics(): string[] {
  return KID_LESSONS.map((l) => l.topic);
}
