import { describe, it, expect, vi } from "vitest"
import { getArtifact, MAX_ARTIFACT_BYTES } from "../../src/tools/get-artifact.js"
import { guardToolResultText } from "../../src/common/index.js"
import { JenkinsClient } from "../../src/lib/client.js"

const clientReturning = (buf: Buffer) =>
  ({ downloadArtifact: vi.fn().mockResolvedValue(buf) }) as unknown as JenkinsClient

const input = { jobName: "app", buildNumber: 3, relativePath: "dist/big.bin" }

describe("getArtifact size limit", () => {
  it("returns an artifact at the limit whole, without truncation", async () => {
    const result = await getArtifact(
      clientReturning(Buffer.alloc(MAX_ARTIFACT_BYTES, 1)),
      input,
    )
    const text = JSON.stringify(result, null, 2)
    expect(guardToolResultText(text)).toBe(text)
  })

  it("refuses an artifact too large for one tool result", async () => {
    await expect(
      getArtifact(clientReturning(Buffer.alloc(MAX_ARTIFACT_BYTES + 1)), input),
    ).rejects.toMatchObject({ code: "ARTIFACT_TOO_LARGE" })
  })
})
