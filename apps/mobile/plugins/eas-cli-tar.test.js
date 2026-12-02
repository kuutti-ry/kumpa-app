/**
 * @jest-environment node
 */
const { mkdir, mkdtemp, readFile, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { dirname, join } = require("node:path");

// pnpm-workspace.yaml overrides the tar 7 under eas-cli across a major, to 8
// (the advisories of 2026-11-28, whose fixes tar 7 never got). These are the
// calls of the commands this repository runs, with the options eas-cli passes:
// `eas build` packs the project and lists the archive for its metadata
// (build/utils/repository.js), a simulator build is packed one entry at a time
// (simulator/appArchive.js), and `eas build:download` unpacks what it fetched
// (utils/download.js). A tar that stops answering one of them fails here and
// not in a build. Two calls tar 8 does not answer, in commands nobody runs
// here: `eas new` unpacks a template from a stream (tar 8's extract wants a
// file), and `eas upload` reads an entry of a listing as a stream. Goes with
// the override.
const tar = require(
  require.resolve("tar", { paths: [dirname(require.resolve("eas-cli/package.json"))] }),
);

let root;
let project;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "kuutti-eas-cli-tar-"));
  project = join(root, "project-files");
  await mkdir(join(project, "src", "deep"), { recursive: true });
  await mkdir(join(project, ".git"));
  await writeFile(join(project, "app.json"), '{"name":"kumpa"}');
  await writeFile(join(project, "src", "deep", "index.ts"), "export const one = 1;\n");
  await writeFile(join(project, ".git", "HEAD"), "ref: refs/heads/main\n");
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

async function entriesOf(file) {
  const entries = [];
  await tar.list({
    file,
    onentry: (entry) => entries.push({ type: entry.type, path: entry.path }),
  });
  return entries;
}

describe("the project eas-cli packs for a build, through the tar the override gives it", () => {
  let archive;
  const written = [];

  beforeAll(async () => {
    archive = join(root, "project.tar.gz");
    await tar.create(
      {
        cwd: project,
        file: archive,
        prefix: "project",
        gzip: true,
        portable: true,
        onWriteEntry(entry) {
          written.push(entry.type);
          if (entry.type === "Directory" && entry.stat) entry.stat.mode |= 0o200;
        },
      },
      ["."],
    );
  });

  it("is a gzip file", async () => {
    const head = await readFile(archive);

    expect([head[0], head[1]]).toEqual([0x1f, 0x8b]);
  });

  it("tells eas-cli of every entry as it writes it, directories among them", () => {
    expect(written.filter((type) => type === "File")).toHaveLength(3);
    expect(written).toContain("Directory");
  });

  it("lists its files under the prefix, by type and path, as the build's metadata reads them", async () => {
    const files = (await entriesOf(archive))
      .filter((entry) => entry.type === "File" && !entry.path.includes(".git/"))
      .map((entry) => entry.path);

    expect(files.sort()).toEqual(["project/app.json", "project/src/deep/index.ts"]);
  });

  it("unpacks from a file into a directory", async () => {
    const out = join(root, "from-file");
    await mkdir(out);
    await tar.extract({ file: archive, cwd: out });

    expect(await readFile(join(out, "project", "src", "deep", "index.ts"), "utf8")).toBe(
      "export const one = 1;\n",
    );
  });
});

describe("the other archives eas-cli makes", () => {
  it("packs a simulator build one entry at a time, under the app's name", async () => {
    const archive = join(root, "app.tar.gz");
    await tar.create(
      { cwd: project, file: archive, prefix: "Kumpa.app", gzip: true, portable: true, jobs: 1 },
      ["."],
    );

    expect((await entriesOf(archive)).map((entry) => entry.path)).toContain("Kumpa.app/app.json");
  });

  it("packs a folder by its name from the directory above it", async () => {
    const archive = join(root, "upload.tar.gz");
    await tar.create({ cwd: root, file: archive, gzip: true }, ["project-files"]);

    expect((await entriesOf(archive)).map((entry) => entry.path)).toContain(
      "project-files/app.json",
    );
  });

  it("refuses to list a file that is no archive", async () => {
    const file = join(root, "not-an-archive.tar.gz");
    await writeFile(file, "this is not a tar file at all, only some words in a row\n".repeat(20));

    await expect(tar.list({ file, strict: true })).rejects.toThrow();
  });
});
