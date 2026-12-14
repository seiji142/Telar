import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";

export class ProjectWriteError extends Error {}

/**
 * Refuses anything that would escape the project folder. A repair patch comes
 * from a model, so the path is untrusted input even when it looks like a
 * relative source path.
 */
function resolveInsideRoot(rootPath: string, relativePath: string): { root: string; target: string } {
  if (path.isAbsolute(relativePath)) {
    throw new ProjectWriteError(`Ruta absoluta rechazada: ${relativePath}`);
  }

  const root = path.resolve(rootPath);
  const normalized = relativePath.split(/[\\/]+/).filter(Boolean).join(path.sep);
  if (!normalized || normalized.split(path.sep).includes("..")) {
    throw new ProjectWriteError(`Ruta fuera del proyecto: ${relativePath}`);
  }

  const target = path.resolve(root, normalized);
  const rootWithSep = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (!target.startsWith(rootWithSep)) {
    throw new ProjectWriteError(`Ruta fuera del proyecto: ${relativePath}`);
  }

  return { root, target };
}

/** Reads a file from the project folder, or null when it is not there. */
export async function readProjectFile(rootPath: string, relativePath: string): Promise<string | null> {
  try {
    const { target } = resolveInsideRoot(rootPath, relativePath);
    return await readFile(target, "utf8");
  } catch {
    return null;
  }
}

/**
 * Writes a patched file back to the project folder, creating directories as
 * needed. Line endings are normalised to LF because every source file the
 * mapper reads is compared as text.
 */
export async function writeProjectFile(
  rootPath: string,
  relativePath: string,
  content: string
): Promise<string> {
  const { root, target } = resolveInsideRoot(rootPath, relativePath);
  await mkdir(path.dirname(target), { recursive: true });
  await assertRealPathInsideRoot(root, target, relativePath);
  await writeFile(target, content.replace(/\r\n/g, "\n"), "utf8");
  return target;
}

function insideRoot(root: string, candidate: string): boolean {
  const rootWithSep = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  return candidate === root || candidate.startsWith(rootWithSep);
}

/**
 * The lexical check does not follow links: a symlinked folder or file inside the
 * audited project could point anywhere on disk, and a model patch would write
 * outside the project. Real paths are verified before the write lands.
 */
async function assertRealPathInsideRoot(root: string, target: string, relativePath: string): Promise<void> {
  let realRoot = root;
  try {
    realRoot = await realpath(root);
  } catch {
    // Missing root: mkdir above already created the chain; realpath of the
    // parent below is the one that has to answer.
  }

  const realParent = await realpath(path.dirname(target));
  if (!insideRoot(realRoot, realParent)) {
    throw new ProjectWriteError(`Ruta fuera del proyecto (enlace): ${relativePath}`);
  }

  try {
    const info = await lstat(target);
    if (info.isSymbolicLink()) {
      throw new ProjectWriteError(`Enlace simbólico rechazado: ${relativePath}`);
    }
    const realTarget = await realpath(target);
    if (!insideRoot(realRoot, realTarget)) {
      throw new ProjectWriteError(`Ruta fuera del proyecto (enlace): ${relativePath}`);
    }
  } catch (error) {
    if (error instanceof ProjectWriteError) throw error;
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}
