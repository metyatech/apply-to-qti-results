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
    assert.strictEqual(applyWithScores(["30", "45"], 80).testScore, "75");
  });
  check(() => {
    assert.strictEqual(
      applyWithScores(["40.123", "40.678"], 80).testScore,
      "80",
    );
  });
  check(() => {
    assert.strictEqual(
      applyWithScores(["80.0000000000000001", "0"], 80).testScore,
      "80",
    );
  });
  check(() => {
    assert.strictEqual(
      applyWithScores([null, null], 80, "100").testScore,
      "80",
    );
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
