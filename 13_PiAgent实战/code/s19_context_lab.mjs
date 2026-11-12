import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { formatSkillsForPrompt, loadProjectContextFiles } from "@earendil-works/pi-coding-agent";

export async function runContextLab() {
  const root = await mkdtemp(join(tmpdir(), "pi-context-lab-"));
  const agentDir = join(root, "agent");
  const project = join(root, "project");
  const cwd = join(project, "child");
  try {
    await mkdir(agentDir, { recursive: true });
    await mkdir(cwd, { recursive: true });
    await writeFile(join(agentDir, "AGENTS.md"), "全局约定：报告用中文。\n");
    await writeFile(join(project, "AGENTS.md"), "项目约定：给出检查证据。\n");
    await writeFile(join(cwd, "AGENTS.md"), "同目录的普通文件不应被选中。\n");
    await writeFile(join(cwd, "AGENTS.override.md"), "子目录约定：先读配置。\n");
    const skillBody = "只有主动读取才会看到的发布步骤：检查版本、记录变更。";
    const skillPath = join(project, "SKILL.md");
    await writeFile(skillPath, skillBody);
    const skills = [{ name: "release-check", description: "检查发布前准备", filePath: skillPath,
      baseDir: project, source: "project", disableModelInvocation: false }];
    // 只展示本实验建立的文件；加载器仍会按照官方规则检查外层祖先目录。
    const files = loadProjectContextFiles({ cwd, agentDir }).filter((file) => file.path.startsWith(root + "/"));
    const catalog = formatSkillsForPrompt(skills);
    return { paths: files.map((file) => relative(root, file.path)),
      contents: files.map((file) => file.content.trim()),
      catalogHasPath: catalog.includes(skillPath), catalogHasBody: catalog.includes(skillBody),
      hiddenCatalog: formatSkillsForPrompt([{ ...skills[0], disableModelInvocation: true }]) };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const observed = await runContextLab();
  observed.paths.forEach((path, i) => console.log(`${i + 1}. ${path}：${observed.contents[i]}`));
  console.log(`技能目录包含位置：${observed.catalogHasPath}`);
  console.log(`技能目录包含全文：${observed.catalogHasBody}`);
  console.log(`禁止模型自动调用后的目录长度：${observed.hiddenCatalog.length}`);
}
