import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { applyScoringUpdates } from "../src/apply-qti-results.js";
import { parseXml } from "../src/xml.js";
import { runImplementation } from "./support/implementation.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const capFixture = path.join(__dirname, "test-cases", "score-cap");
const SCORE_CAP_DECLARATION = `  <qti-outcome-declaration identifier="SCORE_CAP" cardinality="single" base-type="float">
    <qti-default-value><qti-value>80</qti-value></qti-default-value>
  </qti-outcome-declaration>`;

type XmlObject = Record<string, unknown>;

export function runScoreCapChecks(): number {
  let assertions = 0;
  const check = (run: () => void): void => {
    run();
    assertions += 1;
  };

  check(() => {
    const output = applyWithScores(["90", "10"], 80);
    assert.deepStrictEqual(output.itemScores, ["90", "10"]);
    assert.strictEqual(output.testScore, "80");
  });
  check(() => {
    const output = applyWithScores(["30", "45"], 80);
    assert.strictEqual(output.testScore, "75");
    assert.deepStrictEqual(output.itemScores, ["30", "45"]);
  });
  check(() => {
    const output = applyWithScores(["40.123", "40.678"], 80);
    assert.strictEqual(output.testScore, "80");
    assert.deepStrictEqual(output.itemScores, ["40.123", "40.678"]);
  });
  check(() => {
    const output = applyWithScores(["80.0000000000000001", "0"], 80);
    assert.strictEqual(output.testScore, "80");
    assert.deepStrictEqual(output.itemScores, ["80.0000000000000001", "0"]);
  });
  for (const [scores, expected] of [
    [["8.1e1", "0"], "80"],
    [["4.0e1", "4.0e1"], "80"],
    [["1.25e1", "2.5e-1"], "12.75"],
    [["4.0e-1", "7.5e-1"], "1.15"],
    [["79.9999999999999999", "0"], "79.9999999999999999"],
    [["1.25", "2.5"], "3.75"],
  ] as Array<[string[], string]>) {
    check(() => {
      const output = applyWithScores(scores, 80);
      assert.strictEqual(output.testScore, expected);
      assert.deepStrictEqual(output.itemScores, scores);
    });
  }
  for (const [total, expected] of [
    [0, "0"],
    [50, "50"],
    [79, "79"],
    [80, "80"],
    [81, "80"],
    [120, "80"],
  ] as Array<[number, string]>) {
    check(() => {
      const output = applyWithScores([String(total), "0"], 80);
      assert.strictEqual(output.testScore, expected);
      assert.deepStrictEqual(output.itemScores, [String(total), "0"]);
    });
  }
  check(() => {
    const output = applyWithScores([null, null], 80, "8.1e1");
    assert.strictEqual(output.testScore, "80");
    assert.deepStrictEqual(output.itemScores, [undefined, undefined]);
  });
  check(() => {
    assert.strictEqual(
      applyWithScores(["0x10", "bad-float"], 80, "81").testScore,
      "80",
    );
  });
  check(() => {
    assert.strictEqual(
      applyWithScores(["0e99999999999999999999", null], 80).testScore,
      "0",
    );
  });
  check(() => {
    assert.throws(() => applyWithScores(["1e10001", "0"], 80), /exact range/);
  });
  check(() => {
    assert.strictEqual(applyWithScores([null, null], 80).testScore, undefined);
  });
  check(() => {
    assert.strictEqual(
      applyWithScores([null, null], 80, "not-a-score").testScore,
      "not-a-score",
    );
  });
  for (const scoreCap of [
    0,
    -1,
    1.5,
    Number.MAX_SAFE_INTEGER + 1,
    "80",
  ] as unknown[]) {
    check(() => {
      assert.throws(() => applyWithScores([null, null], scoreCap as number));
    });
  }
  check(() => {
    const criteriaText = Array.from(
      { length: 12 },
      (_value, index) => `<p>[10] Criterion ${index + 1}</p>`,
    ).join("");
    const itemSourceXml = `<qti-assessment-item xmlns="http://www.imsglobal.org/xsd/imsqti_v3p0" identifier="essay"><qti-item-body><qti-rubric-block view="scorer">${criteriaText}</qti-rubric-block></qti-item-body></qti-assessment-item>`;
    const initialOutcomes = Array.from(
      { length: 12 },
      (_value, index) =>
        `<outcomeVariable identifier="RUBRIC_${index + 1}_MET" baseType="boolean"><value>true</value></outcomeVariable>`,
    ).join("");
    let resultsXml = `<assessmentResult xmlns="http://www.imsglobal.org/xsd/imsqti_result_v3p0"><testResult identifier="test"><outcomeVariable identifier="SCORE" baseType="float"><value>80</value></outcomeVariable></testResult><itemResult identifier="essay" sequenceIndex="1"><outcomeVariable identifier="SCORE" baseType="float"><value>100</value></outcomeVariable>${initialOutcomes}</itemResult></assessmentResult>`;
    const apply = (metCount: number): string =>
      applyScoringUpdates({
        resultsXml,
        itemSourceXmls: [itemSourceXml],
        scoringInput: {
          items: [
            {
              identifier: "essay",
              criteria: Array.from({ length: 12 }, (_value, index) => ({
                met: index < metCount,
                criterionText: `Criterion ${index + 1}`,
              })),
            },
          ],
        },
        itemOrder: ["essay"],
        scoreCap: 80,
      });
    const resultScore = (
      xml: string,
      resultName: "testResult" | "itemResult",
    ): string => {
      const result = (parseXml(xml).assessmentResult as XmlObject)[
        resultName
      ] as XmlObject;
      return String(
        (asArray(result.outcomeVariable) as XmlObject[]).find(
          (outcome) => outcome["@_identifier"] === "SCORE",
        )?.value,
      );
    };
    resultsXml = apply(10);
    assert.strictEqual(resultScore(resultsXml, "testResult"), "80");
    assert.strictEqual(resultScore(resultsXml, "itemResult"), "100");
    resultsXml = apply(7);
    assert.strictEqual(resultScore(resultsXml, "testResult"), "70");
    assert.strictEqual(resultScore(resultsXml, "itemResult"), "70");
    const itemResult = (parseXml(resultsXml).assessmentResult as XmlObject)
      .itemResult as XmlObject;
    const metOutcomes = (
      asArray(itemResult.outcomeVariable) as XmlObject[]
    ).filter((outcome) =>
      /^RUBRIC_\d+_MET$/.test(String(outcome["@_identifier"])),
    );
    assert.strictEqual(metOutcomes.length, 12);
    assert.strictEqual(
      metOutcomes.filter((outcome) => outcome.value === "true").length,
      7,
    );
    resultsXml = apply(10);
    assert.strictEqual(resultScore(resultsXml, "testResult"), "80");
    assert.strictEqual(resultScore(resultsXml, "itemResult"), "100");
    assert.strictEqual(apply(10), resultsXml);
  });
  check(() => {
    const output = applyWithScores(["90", "10"]).outputXml;
    assert.strictEqual(output, applyWithScores(["90", "10"]).outputXml);
    assert.strictEqual(applyWithScores(["90", "10"]).testScore, "100");
  });

  check(() => {
    const noExplicitCap = fs
      .readFileSync(path.join(capFixture, "assessment-test.qti.xml"), "utf8")
      .replace(`${SCORE_CAP_DECLARATION}\n`, "")
      .replace(
        "\n  <qti-test-part",
        '\n  <qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="float" normal-maximum="80"/>\n  <qti-test-part',
      );
    const result = runCliFixture(noExplicitCap);
    assert.strictEqual(result.ok, true);
    assert.match(result.outputXml, /<value>100<\/value>/);
  });

  const invalidDeclarations: Array<[string, (xml: string) => string]> = [
    [
      "wrong cardinality",
      (xml) => xml.replace('cardinality="single"', 'cardinality="multiple"'),
    ],
    [
      "wrong base type",
      (xml) => xml.replace('base-type="float"', 'base-type="integer"'),
    ],
    [
      "duplicate declaration",
      (xml) =>
        xml.replace(
          SCORE_CAP_DECLARATION,
          `${SCORE_CAP_DECLARATION}\n${SCORE_CAP_DECLARATION}`,
        ),
    ],
    [
      "missing default",
      (xml) =>
        xml.replace(
          "    <qti-default-value><qti-value>80</qti-value></qti-default-value>\n",
          "",
        ),
    ],
    [
      "duplicate defaults",
      (xml) =>
        xml.replace(
          "<qti-default-value><qti-value>80</qti-value></qti-default-value>",
          "<qti-default-value><qti-value>80</qti-value></qti-default-value><qti-default-value><qti-value>80</qti-value></qti-default-value>",
        ),
    ],
    [
      "missing value",
      (xml) =>
        xml.replace(
          "<qti-default-value><qti-value>80</qti-value></qti-default-value>",
          "<qti-default-value/>",
        ),
    ],
    [
      "duplicate values",
      (xml) =>
        xml.replace(
          "<qti-value>80</qti-value>",
          "<qti-value>80</qti-value><qti-value>80</qti-value>",
        ),
    ],
    [
      "zero",
      (xml) =>
        xml.replace("<qti-value>80</qti-value>", "<qti-value>0</qti-value>"),
    ],
    [
      "negative",
      (xml) =>
        xml.replace("<qti-value>80</qti-value>", "<qti-value>-1</qti-value>"),
    ],
    [
      "fractional",
      (xml) =>
        xml.replace("<qti-value>80</qti-value>", "<qti-value>1.5</qti-value>"),
    ],
    [
      "unsafe integer",
      (xml) =>
        xml.replace(
          "<qti-value>80</qti-value>",
          "<qti-value>9007199254740992</qti-value>",
        ),
    ],
    [
      "nonnumeric",
      (xml) =>
        xml.replace(
          "<qti-value>80</qti-value>",
          "<qti-value>eighty</qti-value>",
        ),
    ],
  ];

  for (const [name, alter] of invalidDeclarations) {
    check(() => {
      const validXml = fs.readFileSync(
        path.join(capFixture, "assessment-test.qti.xml"),
        "utf8",
      );
      const result = runCliFixture(alter(validXml));
      assert.strictEqual(result.ok, false, `${name} SCORE_CAP should fail`);
      assert.match(result.error.reason, /SCORE_CAP/);
      assert.strictEqual(result.resultsUnchanged, true);
    });
  }

  for (const value of ["80.0000000000000001", "79.9999999999999999"]) {
    check(() => {
      const validXml = fs.readFileSync(
        path.join(capFixture, "assessment-test.qti.xml"),
        "utf8",
      );
      const result = runCliFixture(
        validXml.replace(
          "<qti-value>80</qti-value>",
          `<qti-value>${value}</qti-value>`,
        ),
      );
      assert.strictEqual(result.ok, false, `${value} must be rejected`);
      assert.strictEqual(result.resultsUnchanged, true);
    });
  }
  for (const value of ["80.0", "8e1", "+80"]) {
    check(() => {
      const validXml = fs.readFileSync(
        path.join(capFixture, "assessment-test.qti.xml"),
        "utf8",
      );
      const result = runCliFixture(
        validXml.replace(
          "<qti-value>80</qti-value>",
          `<qti-value>${value}</qti-value>`,
        ),
      );
      assert.strictEqual(result.ok, true, `${value} should be accepted`);
    });
  }

  return assertions;
}

function applyWithScores(
  scores: Array<string | null>,
  scoreCap?: number,
  existingTestScore?: string,
): {
  outputXml: string;
  testScore: string | undefined;
  itemScores: Array<string | undefined>;
} {
  const itemOrder = ["item-1", "item-2"];
  const itemSourceXmls = itemOrder.map(
    (identifier) =>
      `<qti-assessment-item xmlns="http://www.imsglobal.org/xsd/imsqti_v3p0" identifier="${identifier}"><qti-item-body><qti-choice-interaction response-identifier="RESPONSE"/></qti-item-body></qti-assessment-item>`,
  );
  const testOutcome =
    existingTestScore === undefined
      ? ""
      : `<outcomeVariable identifier="SCORE" baseType="float"><value>${existingTestScore}</value></outcomeVariable>`;
  const itemResults = scores
    .map((score, index) => {
      const outcome =
        score === null
          ? ""
          : `<outcomeVariable identifier="SCORE" baseType="float"><value>${score}</value></outcomeVariable>`;
      return `<itemResult identifier="item-${index + 1}" sequenceIndex="${index + 1}">${outcome}</itemResult>`;
    })
    .join("");
  const resultsXml = `<assessmentResult xmlns="http://www.imsglobal.org/xsd/imsqti_result_v3p0"><testResult identifier="test-1">${testOutcome}</testResult>${itemResults}</assessmentResult>`;
  const outputXml = applyScoringUpdates({
    resultsXml,
    itemSourceXmls,
    scoringInput: { items: [{ identifier: "item-1", comment: "Reviewed" }] },
    itemOrder,
    scoreCap,
  });
  const resultDoc = parseXml(outputXml).assessmentResult as XmlObject;
  const testResult = resultDoc.testResult as XmlObject;
  const testOutcomes = asArray(testResult.outcomeVariable) as XmlObject[];
  const testScore = testOutcomes.find(
    (outcome) => outcome["@_identifier"] === "SCORE",
  );
  const parsedItemResults = asArray(resultDoc.itemResult) as XmlObject[];
  const itemScores = parsedItemResults.map((itemResult) => {
    const outcomes = asArray(itemResult.outcomeVariable) as XmlObject[];
    const score = outcomes.find(
      (outcome) => outcome["@_identifier"] === "SCORE",
    );
    return score ? String(score.value) : undefined;
  });
  return {
    outputXml,
    testScore: testScore ? String(testScore.value) : undefined,
    itemScores,
  };
}

function runCliFixture(
  assessmentXml: string,
):
  | { ok: true; outputXml: string }
  | { ok: false; error: { reason: string }; resultsUnchanged: boolean } {
  const tempDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "apply-qti-score-cap-"),
  );
  const resultsPath = path.join(tempDir, "results.xml");
  const resultsFixture = path.join(capFixture, "results.input.xml");
  const originalResults = fs.readFileSync(resultsFixture, "utf8");
  fs.writeFileSync(resultsPath, originalResults, "utf8");
  const assessmentTestPath = path.join(tempDir, "assessment-test.qti.xml");
  fs.writeFileSync(assessmentTestPath, assessmentXml, "utf8");
  for (const name of [
    "item-source-1.xml",
    "item-source-2.xml",
    "scoring.json",
  ]) {
    fs.copyFileSync(path.join(capFixture, name), path.join(tempDir, name));
  }

  try {
    const result = runImplementation({
      resultsPath,
      assessmentTestPath,
      scoringPath: path.join(tempDir, "scoring.json"),
    });
    if (result.ok) {
      return { ok: true, outputXml: result.outputXml };
    }
    return {
      ok: false,
      error: result.error,
      resultsUnchanged:
        fs.readFileSync(resultsPath, "utf8") === originalResults,
    };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}
