import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { KofiConversationEngine } from "../src/ai/conversationEngine.js";

function run(): void {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kofi-ai-test-"));
  const sid = "suite_user";
  let passed = 0;

  const check = (name: string, fn: () => void): void => {
    fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  try {
    const ai1 = new KofiConversationEngine({ stateDir: tmpDir });

    check("Navigation & Twi-English blending", () => {
      const r = ai1.respond("Open the market", sid, "en-GH");
      assert.equal(r.intent, "check_market");
      assert.equal(r.navTarget, "market");
      assert.ok(/gua|seesei/i.test(r.spokenReply));
    });

    check("Fuzzy typo recovery -> TTS selectable options", () => {
      const r = ai1.respond("tomat", sid, "en-GH");
      assert.equal(r.intent, "clarify_options");
      assert.ok(Array.isArray(r.slots.options));
      assert.ok((r.slots.options as string[]).length >= 2);
      const chosen = ai1.respond("1", sid, "en-GH");
      assert.equal(chosen.navTarget, "market");
      assert.equal(chosen.slots.crop, "Tomato");
    });

    check("Passive live memory learning & name boundary", () => {
      const r = ai1.respond("My name is Ama and my farm is in Kumasi.", sid, "en-GH");
      assert.equal(r.intent, "memory_save");
      assert.ok(r.spokenReply.includes("Ama"));
      const q = ai1.respond("What is my name?", sid, "en-GH");
      assert.ok(q.spokenReply.includes("Ama"));
      assert.ok(!q.spokenReply.includes("Ama and"));
    });

    check("Scam & phishing message detection (high risk)", () => {
      const r = ai1.respond(
        "Is this a scam: URGENT! MTN official promo! You won GHs 5000. Send your MoMo PIN and click http://bit.ly/free123 within 2 hours or account blocked!",
        sid,
        "en-GH",
      );
      assert.equal(r.intent, "scam_check");
      assert.equal(r.slots.risk_level, "high");
      assert.ok((r.slots.score as number) >= 70);
    });

    check("Price log & real trend calculation", () => {
      const a = ai1.respond("log price: tomato 50 cedis per crate at Makola", sid, "en-GH");
      assert.equal(a.intent, "price_log");
      const b = ai1.respond("log price: tomato 60 cedis per crate at Kumasi", sid, "en-GH");
      assert.equal(b.intent, "price_log");
      const trend = ai1.respond("price trend for tomato", sid, "en-GH");
      assert.equal(trend.intent, "price_trend");
      assert.equal((trend.slots.trend as { average: number }).average, 55);
      const evalOffer = ai1.respond("is 65 cedis a good price for tomato?", sid, "en-GH");
      assert.ok(/above|good/i.test(evalOffer.spokenReply));
    });

    check("Screen reader triggers urgent action notification", () => {
      const sc = ai1.readScreen(
        sid,
        {
          screenName: "sell",
          title: "Sell Produce",
          rawText: "Error: quantity missing.",
          elements: [
            { label: "Quantity", type: "input", value: "", required: true, error: "Required" },
            { label: "Publish", type: "button" },
          ],
        },
        "en-GH",
      );
      assert.equal(sc.requiresUserAction, true);
      const notes = ai1.getNotifications(sid, true);
      assert.ok(notes.length >= 1);
      assert.equal(notes[0].requiresAction, true);
    });

    check("Adaptive kid tutor, age tier, quiz grading & stars", () => {
      const lesson = ai1.respond("Explain Ghana regions for a 6 year old kid", sid, "en-GH");
      assert.equal(lesson.intent, "kid_explain");
      assert.ok(lesson.spokenReply.includes("Accra"));
      const quiz = ai1.respond("quiz me", sid, "en-GH");
      assert.ok(quiz.spokenReply.includes("16") === false);
      const wrong = ai1.respond("2 regions in Mars", sid, "en-GH");
      assert.equal(wrong.slots.correct, false);
      const right = ai1.respond("16 regions and Accra", sid, "en-GH");
      assert.equal(right.slots.correct, true);
      const prog = ai1.respond("kid progress", sid, "en-GH");
      assert.equal(prog.intent, "kid_progress");
      assert.ok((prog.slots.progress as { stars: number }).stars >= 3);
    });

    check("Cross-tool follow-up chaining (turn last reply into reminder)", () => {
      ai1.respond("Deep search tomato yellow leaves", sid, "en-GH");
      const chain = ai1.respond("turn that into a reminder", sid, "en-GH");
      assert.equal(chain.intent, "notifications_add");
    });

    check("Fante & Akuapem dialect detection", () => {
      const f = ai1.detectLanguage("Ebue gua maame nyim", "en-GH");
      assert.equal(f, "tw");
      const aq = ai1.detectLanguage("Yɛbɛkɔ kɔgua ɔkyena", "en-GH");
      assert.equal(aq, "tw");
    });

    check("Disk persistence survives engine restart", () => {
      ai1.flushState();
      const ai2 = new KofiConversationEngine({ stateDir: tmpDir });
      const snap = ai2.getMemorySnapshot(sid);
      assert.ok(snap.facts.some((f) => f.key === "user_name" && f.value === "Ama"));
      assert.ok(snap.prices.length >= 2);
      assert.ok(snap.kidProgress.stars >= 3);
      assert.ok(ai2.getNotifications(sid).length >= 1);
    });

    check("GHarvest roles & tailored next-step guidance", () => {
      const rSid = "role_suite_user";
      const f = ai1.respond("I am a farmer", rSid, "en-GH");
      assert.equal(f.intent, "role_set");
      assert.equal(f.slots.user_role, "farmer");
      assert.ok(/sell|list produce/i.test(f.spokenReply));

      const t = ai1.respond("I am a transporter", rSid, "en-GH");
      assert.equal(t.slots.user_role, "transporter");
      assert.ok(/vehicle|pickup/i.test(t.spokenReply));

      const b = ai1.respond("I am a buyer", rSid, "en-GH");
      assert.equal(b.slots.user_role, "buyer");
      assert.ok(/bulk|source|supplier/i.test(b.spokenReply));

      const s = ai1.respond("I run a processing business", rSid, "en-GH");
      assert.equal(s.slots.user_role, "stakeholder");
      assert.ok(/multi-farm/i.test(s.spokenReply));
    });

    check("6-slot contextual sell flow + 'Can I change the price?'", () => {
      const sSid = "sell_suite_user";
      const s1 = ai1.respond("I want to sell my tomatoes.", sSid, "en-GH");
      assert.equal(s1.intent, "sell_produce");
      assert.ok(/how many/i.test(s1.spokenReply));

      const s2 = ai1.respond("25 crates", sSid, "en-GH");
      assert.equal(s2.slots.unit, "crates");
      assert.ok(/cedis/i.test(s2.spokenReply));

      const s3 = ai1.respond("80 cedis", sSid, "en-GH");
      assert.ok(/where|located/i.test(s3.spokenReply));

      const s4 = ai1.respond("Nsawam", sSid, "en-GH");
      assert.equal(s4.slots.location, "Nsawam");
      assert.ok(/when|available/i.test(s4.spokenReply));

      const s5 = ai1.respond("tomorrow", sSid, "en-GH");
      assert.equal(s5.intent, "sell_produce_confirmation");
      assert.ok(/25 crates/i.test(s5.spokenReply));
      assert.ok(/Nsawam/i.test(s5.spokenReply));
      assert.ok(/tomorrow/i.test(s5.spokenReply));

      // Mid-flow edit question without restarting
      const editQ = ai1.respond("Can I change the price?", sSid, "en-GH");
      assert.equal(editQ.intent, "sell_produce_flow");
      assert.ok(/new asking price/i.test(editQ.spokenReply));

      const newPrice = ai1.respond("90", sSid, "en-GH");
      assert.equal(newPrice.intent, "sell_produce_confirmation");
      assert.equal(newPrice.slots.price, 90);
      assert.equal(newPrice.slots.location, "Nsawam");

      const confirm = ai1.respond("yes", sSid, "en-GH");
      assert.equal(confirm.intent, "sell_produce_unavailable");
      assert.ok(/not connected|nothing was published/i.test(confirm.spokenReply));

      // Post-submit draft edit awareness
      const postEdit = ai1.respond("Can I change the price?", sSid, "en-GH");
      assert.equal(postEdit.intent, "sell_produce_flow");
      assert.ok(/tomato/i.test(postEdit.spokenReply));
    });

    check("Guided transport & multi-farm logistics (never fakes booking)", () => {
      const tSid = "transport_suite_user";
      const t1 = ai1.respond("I have 40 bags of maize and I need a truck.", tSid, "en-GH");
      assert.equal(t1.intent, "find_transport");
      assert.ok(/picked up/i.test(t1.spokenReply));

      const t2 = ai1.respond("Techiman", tSid, "en-GH");
      assert.ok(/delivery location/i.test(t2.spokenReply));

      const t3 = ai1.respond("Kumasi", tSid, "en-GH");
      assert.ok(/collection date/i.test(t3.spokenReply));

      const t4 = ai1.respond("next week", tSid, "en-GH");
      assert.ok(/loading/i.test(t4.spokenReply));

      const t5 = ai1.respond("none", tSid, "en-GH");
      assert.equal(t5.intent, "transport_confirmation");
      assert.ok(/Techiman/i.test(t5.spokenReply));
      assert.ok(/Kumasi/i.test(t5.spokenReply));

      const t6 = ai1.respond("yes", tSid, "en-GH");
      assert.equal(t6.intent, "transport_unavailable");
      assert.equal(t6.slots.booked, false);
      assert.ok(/no vehicle has been booked/i.test(t6.spokenReply));
    });

    check("Buyer discovery, bulk sourcing & honest order/payment checks", () => {
      const qSid = "platform_honesty_user";
      const buyers = ai1.respond("Who is buying cassava around Kumasi?", qSid, "en-GH");
      assert.equal(buyers.intent, "find_buyers");
      assert.equal(buyers.slots.source, "unavailable");
      assert.ok(/not invent buyers/i.test(buyers.spokenReply));

      const bulk = ai1.respond(
        "I need 500 bags of maize for my processing business",
        qSid,
        "en-GH",
      );
      assert.equal(bulk.intent, "bulk_sourcing");
      assert.equal(bulk.slots.multi_farm_eligible, true);
      assert.ok(/multiple farms/i.test(bulk.spokenReply));

      const order = ai1.respond("Has my order been accepted?", qSid, "en-GH");
      assert.equal(order.intent, "order_status");
      assert.ok(/not connected/i.test(order.spokenReply));

      const payment = ai1.respond("Has my payment been released?", qSid, "en-GH");
      assert.equal(payment.slots.payment_verified, false);
      assert.ok(/cannot confirm/i.test(payment.spokenReply));

      const guide = ai1.respond("How do I register as a farmer?", qSid, "en-GH");
      assert.equal(guide.intent, "app_guide");
      assert.equal(guide.navTarget, "profile");
    });

    check("Yellow-leaves diagnostic follow-up & extension officer caution", () => {
      const dSid = "diag_suite_user";
      const d1 = ai1.respond(
        "My tomato plants are developing yellow leaves. What should I do?",
        dSid,
        "en-GH",
      );
      assert.equal(d1.intent, "diagnosis_followup");
      assert.equal(d1.expectsFollowup, true);
      assert.ok(/older leaves at the bottom/i.test(d1.spokenReply));

      const d2 = ai1.respond("The older leaves at the bottom", dSid, "en-GH");
      assert.equal(d2.intent, "diagnosis_followup");
      assert.equal(d2.slots.leaf_position, "bottom");
      assert.equal(d2.slots.recommend_extension_officer, true);
      assert.ok(/extension officer/i.test(d2.spokenReply));
    });

    check("Slower speech toggle & repeat accessibility", () => {
      const vSid = "voice_access_user";
      const slow = ai1.respond("Please speak slower", vSid, "en-GH");
      assert.equal(slow.intent, "speech_rate");
      assert.equal(slow.slots.speech_rate, "slow");
      const next = ai1.respond("How do I confirm that I have received my produce?", vSid, "en-GH");
      assert.equal(next.slots.speech_rate, "slow");
      const rep = ai1.respond("Kofi, repeat that", vSid, "en-GH");
      assert.equal(rep.intent, "meta_repeat");
      assert.equal(rep.slots.speech_rate, "slow");
    });

    check("Connected platform adapter returns real records without claiming booked", () => {
      const connected = new KofiConversationEngine({
        stateDir: tmpDir,
        platformAdapter: {
          searchBuyers: () => ({
            status: "ok",
            records: [
              {
                name: "Adwoa Agro",
                location: "Kumasi",
                crops: ["Cassava"],
                requirements: "Fresh roots, weekly pickup",
              },
            ],
          }),
          searchListings: () => ({
            status: "ok",
            records: [
              {
                id: "L1",
                farmerName: "Kwame Mensah",
                crop: "Maize",
                quantity: 120,
                unit: "bags",
                pricePerUnit: 200,
                location: "Techiman",
                status: "listed",
              },
              {
                id: "L2",
                farmerName: "Ama Serwaa",
                crop: "Maize",
                quantity: 80,
                unit: "bags",
                pricePerUnit: 210,
                location: "Ejura",
                status: "reserved",
              },
            ],
          }),
          getOrderStatus: () => ({
            status: "ok",
            records: [
              {
                orderId: "GH-102",
                status: "pending_farmer_confirmation",
                farmerConfirmed: false,
                paymentStatus: "held_in_escrow",
              },
            ],
          }),
        },
      });
      const cSid = "connected_user";
      const br = connected.respond("Who is buying cassava around Kumasi?", cSid, "en-GH");
      assert.equal(br.slots.source, "platform_record");
      assert.ok(br.spokenReply.includes("Adwoa Agro"));

      const lr = connected.respond("I need 500 bags of maize for my processing business", cSid, "en-GH");
      assert.ok(/1 listed/i.test(lr.spokenReply));
      assert.ok(/1 reserved/i.test(lr.spokenReply));

      const or = connected.respond("Has my order been accepted? #GH-102", cSid, "en-GH");
      assert.ok(or.spokenReply.includes("GH-102"));
      assert.ok(/waiting for farmer confirmation/i.test(or.spokenReply));
    });

    check("Speed benchmark (< 5 ms avg per local turn)", () => {
      const t0 = performance.now();
      for (let i = 0; i < 200; i += 1) {
        ai1.respond(
          i % 4 === 0
            ? "Open the market"
            : i % 4 === 1
              ? "Deep search maize planting"
              : i % 4 === 2
                ? "Explain coding for a kid"
                : "tomat",
          sid,
          "en-GH",
        );
      }
      const avg = (performance.now() - t0) / 200;
      console.log(`BENCH: 200 turns in ${(avg * 200).toFixed(1)} ms (${avg.toFixed(2)} ms/turn)`);
      assert.ok(avg < 5, `Expected < 5 ms/turn, got ${avg.toFixed(2)} ms`);
    });

    console.log(`\nALL ${passed}/${passed} AI SUITE CHECKS PASSED!`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run();
