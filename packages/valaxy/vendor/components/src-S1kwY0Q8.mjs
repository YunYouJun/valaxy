import { _ as notNullish, a as getTransformedPath, b as toArray, d as parseId, f as pascalCase, g as DISABLE_COMMENT, h as stringifyComponentImport, l as matchGlobs, m as shouldTransform, n as escapeSpecialChars, o as isExclude, p as resolveAlias, r as getNameFromFilePath, u as normalizeComponentInfo, v as slash, y as throttle } from "./utils-BfjsfvcK.mjs";
import { existsSync, realpathSync } from "node:fs";
import process from "node:process";
import chokidar from "chokidar";
import { glob, globSync } from "tinyglobby";
import { createUnplugin } from "unplugin";
import { createFilter } from "unplugin-utils";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { createDebug } from "obug";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { isPackageExists } from "local-pkg";
import MagicString from "magic-string";
//#region src/core/type-imports/index.ts
const TypeImportPresets = [{
	from: "vue-router",
	names: ["RouterView", "RouterLink"]
}, {
	from: "vue-starport",
	names: ["Starport", "StarportCarrier"]
}];
//#endregion
//#region src/core/type-imports/detect.ts
function detectTypeImports() {
	return TypeImportPresets.map((i) => isPackageExists(i.from) ? i : void 0).filter(notNullish);
}
function resolveTypeImports(imports) {
	return imports.flatMap((i) => i.names.map((n) => ({
		from: i.from,
		name: n,
		as: n
	})));
}
//#endregion
//#region src/core/declaration.ts
function scanTemplateEnd(code, start) {
	let i = start + 1;
	while (i < code.length) {
		const ch = code[i];
		if (ch === "\\") {
			i += 2;
			continue;
		}
		if (ch === "`") return i + 1;
		if (ch === "$" && code[i + 1] === "{") {
			i += 2;
			let braceDepth = 1;
			while (i < code.length && braceDepth > 0) {
				const inner = code[i];
				if (inner === "\\") {
					i += 2;
					continue;
				}
				if (inner === "'" || inner === '"' || inner === "`") {
					i = scanStringEnd(code, i);
					continue;
				}
				if (inner === "/" && code[i + 1] === "/") {
					const nl = code.indexOf("\n", i + 2);
					i = nl === -1 ? code.length : nl + 1;
					continue;
				}
				if (inner === "/" && code[i + 1] === "*") {
					const close = code.indexOf("*/", i + 2);
					i = close === -1 ? code.length : close + 2;
					continue;
				}
				if (inner === "{") braceDepth += 1;
				else if (inner === "}") braceDepth -= 1;
				i += 1;
			}
			continue;
		}
		i += 1;
	}
	return code.length;
}
function scanStringEnd(code, start) {
	const quote = code[start];
	if (quote === "`") return scanTemplateEnd(code, start);
	for (let i = start + 1; i < code.length; i += 1) {
		const ch = code[i];
		if (ch === "\\") {
			i += 1;
			continue;
		}
		if (ch === "\n" || ch === "\r") return i;
		if (ch === quote) return i + 1;
	}
	return code.length;
}
function stripDeclarationComments(code) {
	let out = "";
	for (let i = 0; i < code.length; ) {
		const ch = code[i];
		if (ch === "'" || ch === '"' || ch === "`") {
			const end = scanStringEnd(code, i);
			out += code.slice(i, end);
			i = end;
			continue;
		}
		if (ch === "/" && code[i + 1] === "/") {
			const nl = code.indexOf("\n", i + 2);
			i = nl === -1 ? code.length : nl;
			continue;
		}
		if (ch === "/" && code[i + 1] === "*") {
			const close = code.indexOf("*/", i + 2);
			i = close === -1 ? code.length : close + 2;
			continue;
		}
		out += ch;
		i += 1;
	}
	return out;
}
function findInterfaceOpenBrace(code, interfaceName) {
	const headerRE = new RegExp(`export\\s+interface\\s+${interfaceName}\\s*\\{`, "y");
	for (let i = 0; i < code.length; ) {
		const ch = code[i];
		if (ch === "'" || ch === '"' || ch === "`") {
			i = scanStringEnd(code, i);
			continue;
		}
		if (ch === "e") {
			const prev = i > 0 ? code[i - 1] : "";
			if (!prev || !/[A-Za-z0-9_$]/.test(prev)) {
				headerRE.lastIndex = i;
				const match = headerRE.exec(code);
				if (match) return match.index + match[0].length - 1;
			}
		}
		i += 1;
	}
	return -1;
}
function extractInterfaceBody(code, interfaceName) {
	const openBrace = findInterfaceOpenBrace(code, interfaceName);
	if (openBrace === -1) return void 0;
	let depth = 0;
	for (let i = openBrace; i < code.length; ) {
		const ch = code[i];
		if (ch === "'" || ch === '"' || ch === "`") {
			i = scanStringEnd(code, i);
			continue;
		}
		if (ch === "{") depth += 1;
		else if (ch === "}") {
			depth -= 1;
			if (depth === 0) return code.slice(openBrace + 1, i);
		}
		i += 1;
	}
	return void 0;
}
const IDENT_START_RE = /[\p{ID_Start}$_]/u
const IDENT_CONT_RE = /[\p{ID_Continue}$]/u

function createNullMap(source) {
	const map = Object.create(null);
	if (source) {
		for (const [key, val] of Object.entries(source)) Object.defineProperty(map, key, {
			value: val,
			enumerable: true,
			writable: true,
			configurable: true
		});
	}
	return map;
}

function readCodePointAt(str, idx) {
	const cp = str.codePointAt(idx);
	if (cp === void 0) return {
		ch: "",
		len: 0
	};
	const ch = String.fromCodePoint(cp);
	return {
		ch,
		len: ch.length
	};
}

function scanBalancedGroup(body, start, openCh, closeCh) {
	if (body[start] !== openCh) return start;
	let i = start + 1;
	let depth = 1;
	while (i < body.length && depth > 0) {
		const ch = body[i];
		if (ch === "'" || ch === '"' || ch === "`") {
			i = scanStringEnd(body, i);
			continue;
		}
		if (ch === openCh) depth += 1;
		else if (ch === closeCh && !(closeCh === ">" && body[i - 1] === "=")) depth -= 1;
		i += 1;
	}
	return i;
}

function decodeQuotedKey(rawKey) {
	return rawKey.replace(/\\(?:\r\n|[\n\r]|u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|(.))/gs, (_m, braceHex, uHex, xHex, single) => {
		if (braceHex !== void 0) return String.fromCodePoint(Number.parseInt(braceHex, 16));
		if (uHex !== void 0) return String.fromCharCode(Number.parseInt(uHex, 16));
		if (xHex !== void 0) return String.fromCharCode(Number.parseInt(xHex, 16));
		if (single === void 0) return "";
		switch (single) {
			case "b": return "\b";
			case "f": return "\f";
			case "n": return "\n";
			case "r": return "\r";
			case "t": return "\t";
			case "v": return "\v";
			case "0": return "\0";
			default: return single;
		}
	});
}

function skipMemberModifier(body, start) {
	if (!body.startsWith("readonly", start)) return start;
	let i = start + "readonly".length;
	if (i >= body.length || !/\s/.test(body[i])) return start;
	while (i < body.length && /\s/.test(body[i])) i += 1;
	if (i >= body.length || body[i] === ":" || body[i] === "?" || body[i] === "(" || body[i] === "<") return start;
	return i;
}

function skipAccessorKeyword(body, start) {
	if (!body.startsWith("get", start) && !body.startsWith("set", start)) return start;
	let i = start + 3;
	if (i >= body.length || !/\s/.test(body[i])) return start;
	while (i < body.length && /\s/.test(body[i])) i += 1;
	if (i >= body.length || body[i] === ":" || body[i] === "?" || body[i] === "(" || body[i] === "<") return start;
	return i;
}

function startsInterfaceMember(body, start) {
	if (start >= body.length) return true;
	let i = skipMemberModifier(body, start);
	i = skipAccessorKeyword(body, i);
	if (body[i] === "(") {
		i = scanBalancedGroup(body, i, "(", ")");
		while (i < body.length && /\s/.test(body[i])) i += 1;
		return body[i] === ":";
	}
	if (body[i] === "<") {
		i = scanBalancedGroup(body, i, "<", ">");
		while (i < body.length && /\s/.test(body[i])) i += 1;
		if (body[i] !== "(") return false;
		i = scanBalancedGroup(body, i, "(", ")");
		while (i < body.length && /\s/.test(body[i])) i += 1;
		return body[i] === ":";
	}
	if (body.startsWith("new", i) && i + 3 < body.length && (/[\s(<]/.test(body[i + 3]))) {
		i += 3;
		while (i < body.length && /\s/.test(body[i])) i += 1;
		if (body[i] === "<") {
			i = scanBalancedGroup(body, i, "<", ">");
			while (i < body.length && /\s/.test(body[i])) i += 1;
		}
		if (body[i] !== "(") return false;
		i = scanBalancedGroup(body, i, "(", ")");
		while (i < body.length && /\s/.test(body[i])) i += 1;
		return body[i] === ":";
	}
	if (body[i] === "[") {
		i = scanBalancedGroup(body, i, "[", "]");
	} else if (body[i] === "'" || body[i] === '"') {
		i = scanStringEnd(body, i);
	} else {
		const first = readCodePointAt(body, i);
		if (!first.ch || (!IDENT_START_RE.test(first.ch) && !/\d/.test(first.ch))) return false;
		i += first.len;
		while (i < body.length) {
			const next = readCodePointAt(body, i);
			if (!next.ch || !IDENT_CONT_RE.test(next.ch)) break;
			i += next.len;
		}
	}
	while (i < body.length && /\s/.test(body[i])) i += 1;
	if (body[i] === "?") {
		i += 1;
		while (i < body.length && /\s/.test(body[i])) i += 1;
	}
	if (body[i] === "<") {
		i = scanBalancedGroup(body, i, "<", ">");
		while (i < body.length && /\s/.test(body[i])) i += 1;
		if (body[i] !== "(") return false;
	}
	if (body[i] === "(") {
		i = scanBalancedGroup(body, i, "(", ")");
		let sawNewline = false;
		while (i < body.length && /\s/.test(body[i])) {
			if (body[i] === "\n" || body[i] === "\r") sawNewline = true;
			i += 1;
		}
		return sawNewline || body[i] === ":" || body[i] === ";" || body[i] === "," || body.startsWith("//", i) || i >= body.length;
	}
	return body[i] === ":";
}

function scanSimplePropertyHeader(body, afterModifier) {
	const len = body.length;
	let i = afterModifier;
	let rawKey = null;
	if (body[i] === "'" || body[i] === '"') {
		const keyEnd = scanStringEnd(body, i);
		const inner = body.slice(i + 1, keyEnd > i + 1 && body[keyEnd - 1] === body[i] ? keyEnd - 1 : keyEnd);
		rawKey = decodeQuotedKey(inner);
		i = keyEnd;
	} else if (body[i] && body[i] !== "[" && body[i] !== "(" && body[i] !== "<") {
		const first = readCodePointAt(body, i);
		if (first.ch && IDENT_START_RE.test(first.ch)) {
			const keyStart = i;
			i += first.len;
			while (i < len) {
				const next = readCodePointAt(body, i);
				if (!next.ch || !IDENT_CONT_RE.test(next.ch)) break;
				i += next.len;
			}
			rawKey = body.slice(keyStart, i);
		}
	}
	if (!rawKey) return null;
	while (i < len && /\s/.test(body[i])) i += 1;
	if (body[i] === "?") {
		i += 1;
		while (i < len && /\s/.test(body[i])) i += 1;
	}
	if (body[i] !== ":") return null;
	i += 1;
	while (i < len && /\s/.test(body[i])) i += 1;
	return {
		key: rawKey,
		valStart: i
	};
}

function extractImports(body) {
	const entries = createNullMap();
	const rawEntries = createNullMap();
	const members = [];
	let i = 0;
	const len = body.length;
	while (i < len) {
		while (i < len && /[\s,;]/.test(body[i])) i += 1;
		if (i >= len) break;
		const memberStart = i;
		const afterModifier = skipMemberModifier(body, i);
		const simpleProp = scanSimplePropertyHeader(body, afterModifier);
		i = simpleProp ? simpleProp.valStart : memberStart;
		let braceDepth = 0;
		let parenDepth = 0;
		let bracketDepth = 0;
		let angleDepth = 0;
		while (i < len) {
			const ch = body[i];
			if (ch === "'" || ch === '"' || ch === "`") {
				i = scanStringEnd(body, i);
				continue;
			}
			if (ch === "{") braceDepth += 1;
			else if (ch === "}" && braceDepth > 0) braceDepth -= 1;
			else if (ch === "(") parenDepth += 1;
			else if (ch === ")" && parenDepth > 0) parenDepth -= 1;
			else if (ch === "[") bracketDepth += 1;
			else if (ch === "]" && bracketDepth > 0) bracketDepth -= 1;
			else if (ch === "<") angleDepth += 1;
			else if (ch === ">" && angleDepth > 0 && body[i - 1] !== "=") angleDepth -= 1;
			else if (braceDepth === 0 && parenDepth === 0 && bracketDepth === 0 && angleDepth === 0) {
				if (ch === ";" || ch === ",") break;
				if (ch === "\n" || ch === "\r") {
					let nextIdx = i + 1;
					while (nextIdx < len && /\s/.test(body[nextIdx])) nextIdx += 1;
					if (startsInterfaceMember(body, nextIdx)) break;
				}
			}
			i += 1;
		}
		const rawSpan = body.slice(memberStart, i).trim();
		if (simpleProp) {
			const val = body.slice(simpleProp.valStart, i).trim();
			if (simpleProp.key && val) {
				Object.defineProperty(entries, simpleProp.key, {
					value: val,
					enumerable: true,
					writable: true,
					configurable: true
				});
				Object.defineProperty(rawEntries, simpleProp.key, {
					value: rawSpan,
					enumerable: true,
					writable: true,
					configurable: true
				});
				members.push({
					key: simpleProp.key,
					val,
					raw: rawSpan
				});
			}
		} else if (rawSpan) {
			members.push({
				key: null,
				val: null,
				raw: rawSpan
			});
		}
		if (i < len && (body[i] === ";" || body[i] === ",")) i += 1;
	}
	return {
		entries,
		rawEntries,
		members
	};
}
function parseDeclaration(code) {
	if (!code) return;
	code = stripDeclarationComments(code);
	const imports = {
		component: createNullMap(),
		directive: createNullMap(),
		rawComponent: createNullMap(),
		rawDirective: createNullMap(),
		componentMembers: [],
		directiveMembers: []
	};
	const componentBody = extractInterfaceBody(code, "GlobalComponents");
	if (componentBody != null) {
		const parsed = extractImports(componentBody);
		imports.component = parsed.entries;
		imports.rawComponent = parsed.rawEntries;
		imports.componentMembers = parsed.members;
	}
	const directiveBody = extractInterfaceBody(code, "GlobalDirectives");
	if (directiveBody != null) {
		const parsed = extractImports(directiveBody);
		imports.directive = parsed.entries;
		imports.rawDirective = parsed.rawEntries;
		imports.directiveMembers = parsed.members;
	}
	return imports;
}
/**
* Converts `ComponentInfo` to an array
*
* `[name, "typeof import(path)[importName]"]`
*/
function stringifyComponentInfo(filepath, { from: path, as: name, name: importName }, importPathTransform) {
	if (!name) return void 0;
	path = getTransformedPath(path, importPathTransform);
	return [name, `typeof import('${slash(isAbsolute(path) ? `./${relative(dirname(filepath), path)}` : path)}')['${importName || "default"}']`];
}
/**
* Converts array of `ComponentInfo` to an import map
*
* `{ name: "typeof import(path)[importName]", ... }`
*/
function stringifyComponentsInfo(filepath, components, importPathTransform) {
	const result = createNullMap();
	for (const info of components) {
		const entry = stringifyComponentInfo(filepath, info, importPathTransform);
		if (entry) Object.defineProperty(result, entry[0], {
			value: entry[1],
			enumerable: true,
			writable: true,
			configurable: true
		});
	}
	return result;
}
function getDeclarationImports(ctx, filepath) {
	const component = stringifyComponentsInfo(filepath, [...Object.values({
		...ctx.componentCustomMap,
		...ctx.componentNameMap
	}), ...resolveTypeImports(ctx.options.types)], ctx.options.importPathTransform);
	const directive = stringifyComponentsInfo(filepath, Object.values(ctx.directiveCustomMap), ctx.options.importPathTransform);
	if (Object.keys(component).length + Object.keys(directive).length === 0) return;
	return {
		component,
		directive
	};
}
function stringifyDeclarationImports(imports, rawSpans) {
	return Object.entries(imports).sort(([a], [b]) => a.localeCompare(b)).map(([name, v]) => {
		if (rawSpans && Object.prototype.hasOwnProperty.call(rawSpans, name)) return rawSpans[name];
		if (!/^\w+$/.test(name)) name = `'${name.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
		return `${name}: ${v}`;
	});
}
const TSX_GLOBAL_RESERVED_KEYWORDS = new Set([
	"break", "case", "catch", "class", "const", "continue", "debugger", "default",
	"delete", "do", "else", "enum", "export", "extends", "false", "finally",
	"for", "function", "if", "import", "in", "instanceof", "new", "null",
	"return", "super", "switch", "this", "throw", "true", "try", "typeof",
	"var", "void", "while", "with", "implements", "interface", "let", "package",
	"private", "protected", "public", "static", "yield", "await", "any", "boolean",
	"number", "string", "symbol", "bigint", "unknown", "never", "object",
	"undefined"
]);
function isValidTsxGlobalIdentifier(name) {
	return /^[$_\p{ID_Start}][$\u200C\u200D\p{ID_Continue}]*$/u.test(name) && !TSX_GLOBAL_RESERVED_KEYWORDS.has(name);
}
function getDeclaration(ctx, filepath, originalImports, forceWriteEmpty = false) {
	const imports = getDeclarationImports(ctx, filepath) || {
		component: createNullMap(),
		directive: createNullMap()
	};
	const originalComponent = createNullMap();
	const survivingRawComponent = createNullMap();
	const survivingRawDirective = createNullMap();
	const extraComponentMembers = [];
	const extraDirectiveMembers = [];
	let prunedAny = false;
	if (originalImports?.componentMembers) {
		for (const member of originalImports.componentMembers) {
			if (member.key === null) extraComponentMembers.push(member.raw);
		}
	}
	if (originalImports?.directiveMembers) {
		for (const member of originalImports.directiveMembers) {
			if (member.key === null) extraDirectiveMembers.push(member.raw);
		}
	}
	if (originalImports?.component) {
		for (const [key, val] of Object.entries(originalImports.component)) {
			const prunedFroms = ctx._prunedCustomDeclarations?.get(key);
			let shouldPrune = Boolean(prunedFroms?.has(null));
			if (!shouldPrune && prunedFroms && prunedFroms.size > 0) {
				for (const prunedFrom of prunedFroms) {
					if (!prunedFrom) continue;
					const expected = stringifyComponentInfo(filepath, {
						as: key,
						from: prunedFrom
					}, ctx.options.importPathTransform)?.[1];
					if (expected === val) {
						shouldPrune = true;
						break;
					}
				}
			}
			if (!shouldPrune && ctx._declarationPruners?.size > 0) {
				for (const pruner of ctx._declarationPruners) {
					if (pruner(key, val, filepath)) {
						shouldPrune = true;
						break;
					}
				}
			}
			if (shouldPrune) prunedAny = true;
			else {
				Object.defineProperty(originalComponent, key, {
					value: val,
					enumerable: true,
					writable: true,
					configurable: true
				});
				if (
					originalImports.rawComponent
					&& Object.prototype.hasOwnProperty.call(originalImports.rawComponent, key)
					&& !Object.prototype.hasOwnProperty.call(imports.component, key)
				) {
					Object.defineProperty(survivingRawComponent, key, {
						value: originalImports.rawComponent[key],
						enumerable: true,
						writable: true,
						configurable: true
					});
				}
			}
		}
	}
	if (originalImports?.directive && originalImports.rawDirective) {
		for (const key of Object.keys(originalImports.directive)) {
			if (
				Object.prototype.hasOwnProperty.call(originalImports.rawDirective, key)
				&& !Object.prototype.hasOwnProperty.call(imports.directive, key)
			) {
				Object.defineProperty(survivingRawDirective, key, {
					value: originalImports.rawDirective[key],
					enumerable: true,
					writable: true,
					configurable: true
				});
			}
		}
	}
	if (Object.keys(imports.component).length === 0 && Object.keys(imports.directive).length === 0 && extraComponentMembers.length === 0 && extraDirectiveMembers.length === 0 && !prunedAny && !forceWriteEmpty) return;
	const mergedComponent = createNullMap(originalComponent);
	for (const [key, val] of Object.entries(imports.component)) Object.defineProperty(mergedComponent, key, {
		value: val,
		enumerable: true,
		writable: true,
		configurable: true
	});
	const mergedDirective = createNullMap(originalImports?.directive);
	for (const [key, val] of Object.entries(imports.directive)) Object.defineProperty(mergedDirective, key, {
		value: val,
		enumerable: true,
		writable: true,
		configurable: true
	});
	const tsxComponentDeclarations = Object.entries(mergedComponent)
		.filter(([name]) => isValidTsxGlobalIdentifier(name))
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([name, v]) => `const ${name}: ${v}`);
	const declarations = {
		component: [...stringifyDeclarationImports(mergedComponent, survivingRawComponent), ...extraComponentMembers],
		directive: [...stringifyDeclarationImports(mergedDirective, survivingRawDirective), ...extraDirectiveMembers]
	};
	let code = `/* eslint-disable */
// @ts-nocheck
// biome-ignore lint: disable
// oxlint-disable
// ------
// Generated by unplugin-vue-components
// Read more: https://github.com/vuejs/core/pull/3399
${ctx.options.dtsTsx ? `import { GlobalComponents } from 'vue'\n` : ""}
export {}

/* prettier-ignore */
declare module 'vue' {`;
	if (Object.keys(declarations.component).length > 0) code += `
  export interface GlobalComponents {
    ${declarations.component.join("\n    ")}
  }`;
	if (Object.keys(declarations.directive).length > 0) code += `
  export interface GlobalDirectives {
    ${declarations.directive.join("\n    ")}
  }`;
	code += "\n}\n";
	if (ctx.options.dtsTsx) {
		if (tsxComponentDeclarations.length > 0) code += `
// For TSX support
declare global {
  ${tsxComponentDeclarations.join("\n  ")}
}`;
	}
	return code;
}
async function writeFile$1(filePath, content) {
	await mkdir(dirname(filePath), { recursive: true });
	return await writeFile(filePath, content, "utf-8");
}
async function writeDeclaration(ctx, filepath, removeUnused = false) {
	const originalContent = existsSync(filepath) ? await readFile(filepath, "utf-8") : "";
	const parsedOriginal = originalContent ? parseDeclaration(originalContent) : void 0;
	const hasExistingEntries = Boolean(
		parsedOriginal
		&& (Object.keys(parsedOriginal.component || {}).length > 0 || Object.keys(parsedOriginal.directive || {}).length > 0)
	);
	const code = getDeclaration(ctx, filepath, removeUnused ? void 0 : parsedOriginal, removeUnused && hasExistingEntries);
	if (!code) return;
	if (code !== originalContent) await writeFile$1(filepath, code);
}
async function writeComponentsJson(ctx, _removeUnused = false) {
	if (!ctx.dumpComponentsInfoPath) return;
	const components = [...Object.entries({
		...ctx.componentNameMap,
		...ctx.componentCustomMap
	}).map(([_, { name, as, from }]) => ({
		name: name || "default",
		as,
		from
	})), ...resolveTypeImports(ctx.options.types)];
	await writeFile$1(ctx.dumpComponentsInfoPath, JSON.stringify(components, null, 2));
}
//#endregion
//#region src/core/fs/glob.ts
const debug$4 = createDebug("unplugin-vue-components:glob");
function searchComponents(ctx) {
	debug$4(`started with: [${ctx.options.globs.join(", ")}]`);
	const root = ctx.root;
	const files = globSync(ctx.options.globs, {
		ignore: ctx.options.globsExclude,
		onlyFiles: true,
		cwd: root,
		absolute: true,
		expandDirectories: false
	});
	if (!files.length && !ctx.options.resolvers?.length) console.warn("[unplugin-vue-components] no components found");
	debug$4(`${files.length} components found.`);
	ctx.addComponents(files);
}
//#endregion
//#region src/core/options.ts
const defaultOptions = {
	dirs: "src/components",
	extensions: "vue",
	deep: true,
	dts: isPackageExists("typescript"),
	dtsTsx: isPackageExists("@vitejs/plugin-vue-jsx"),
	directoryAsNamespace: false,
	collapseSamePrefixes: false,
	globalNamespaces: [],
	transformerUserResolveFunctions: true,
	resolvers: [],
	importPathTransform: (v) => v,
	allowOverrides: false,
	sourcemap: true,
	dumpComponentsInfo: false,
	syncMode: "default",
	prefix: ""
};
function normalizeResolvers(resolvers) {
	return toArray(resolvers).flat().map((r) => typeof r === "function" ? {
		resolve: r,
		type: "component"
	} : r);
}
// Vite resolves its root before scanning. Match its spelling even when a
// component directory does not exist yet or the path ends in a glob.
function realpathPrefix(path) {
	try {
		return realpathSync.native(path);
	} catch {
		const parent = dirname(path);
		return parent === path ? path : join(realpathPrefix(parent), basename(path));
	}
}
function resolveOptions(options, root, resolveSymlinks = false) {
	function resolveGlob(glob) {
		const negated = glob.startsWith("!");
		const path = resolve(root, negated ? glob.slice(1) : glob);
		return (negated ? "!" : "") + slash(resolveSymlinks ? realpathPrefix(path) : path);
	}
	const resolved = Object.assign({}, defaultOptions, options);
	resolved.resolvers = normalizeResolvers(resolved.resolvers);
	resolved.extensions = toArray(resolved.extensions);
	if (resolved.globs) {
		resolved.globs = toArray(resolved.globs).map(resolveGlob);
		resolved.resolvedDirs = [];
	} else {
		const extsGlob = resolved.extensions.length === 1 ? resolved.extensions : `{${resolved.extensions.join(",")}}`;
		resolved.dirs = toArray(resolved.dirs);
		const globs = resolved.dirs.map(resolveGlob);
		resolved.resolvedDirs = globs.filter((i) => !i.startsWith("!"));
		resolved.globs = globs.map((i) => {
			let prefix = "";
			if (i.startsWith("!")) {
				prefix = "!";
				i = i.slice(1);
			}
			return resolved.deep ? prefix + escapeSpecialChars(slash(join(i, `**/*.${extsGlob}`))) : prefix + escapeSpecialChars(slash(join(i, `*.${extsGlob}`)));
		});
		if (!resolved.extensions.length) throw new Error("[unplugin-vue-components] `extensions` option is required to search for components");
	}
	resolved.globsExclude = toArray(resolved.globsExclude || []).map(resolveGlob);
	resolved.globs = resolved.globs.filter((i) => {
		if (!i.startsWith("!")) return true;
		resolved.globsExclude.push(i.slice(1));
		return false;
	});
	resolved.dts = !resolved.dts ? false : resolve(root, typeof resolved.dts === "string" ? resolved.dts : "components.d.ts");
	if (!resolved.types && resolved.dts) resolved.types = detectTypeImports();
	resolved.types = resolved.types || [];
	resolved.root = root;
	resolved.directives ??= resolved.resolvers.some((i) => i.type === "directive");
	return resolved;
}
//#endregion
//#region src/core/transforms/component.ts
const debug$3 = createDebug("unplugin-vue-components:transform:component");
function resolveVue3$1(code, s, transformerUserResolveFunctions) {
	const results = [];
	/**
	* when using some plugin like plugin-vue-jsx, resolveComponent will be imported as resolveComponent1 to avoid duplicate import
	*/
	for (const match of code.matchAll(/_?resolveComponent\d*\("(.+?)"\)/g)) {
		if (!transformerUserResolveFunctions && !match[0].startsWith("_")) continue;
		const matchedName = match[1];
		if (match.index != null && matchedName && !matchedName.startsWith("_")) {
			const start = match.index;
			const end = start + match[0].length;
			results.push({
				rawName: matchedName,
				replace: (resolved) => s.overwrite(start, end, resolved)
			});
		}
	}
	return results;
}
async function transformComponent(code, s, ctx, sfcPath) {
	let no = 0;
	const results = resolveVue3$1(code, s, ctx.options.transformerUserResolveFunctions);
	for (const { rawName, replace } of results) {
		debug$3(`| ${rawName}`);
		const name = pascalCase(rawName);
		ctx.updateUsageMap(sfcPath, [name]);
		const component = await ctx.findComponent(name, "component", [sfcPath]);
		if (component) {
			const varName = `__unplugin_components_${no}`;
			s.prepend(`${stringifyComponentImport({
				...component,
				as: varName
			}, ctx)};\n`);
			no += 1;
			replace(varName);
		}
	}
	debug$3(`^ (${no})`);
}
//#endregion
//#region src/core/transforms/directive.ts
const debug$2 = createDebug("unplugin-vue-components:transform:directive");
async function transformDirective(code, s, ctx, sfcPath) {
	let no = 0;
	const results = resolveVue3(code, s, ctx.options.transformerUserResolveFunctions);
	for (const { rawName, replace } of results) {
		debug$2(`| ${rawName}`);
		const name = `v${pascalCase(rawName)}`;
		ctx.updateUsageMap(sfcPath, [name]);
		const directive = await ctx.findComponent(name, "directive", [sfcPath]);
		if (!directive) continue;
		const varName = `__unplugin_directives_${no}`;
		s.prepend(`${stringifyComponentImport({
			...directive,
			as: varName
		}, ctx)};\n`);
		no += 1;
		replace(varName);
	}
	debug$2(`^ (${no})`);
}
function resolveVue3(code, s, transformerUserResolveFunctions) {
	const results = [];
	for (const match of code.matchAll(/_?resolveDirective\("(.+?)"\)/g)) {
		const matchedName = match[1];
		if (!transformerUserResolveFunctions && !match[0].startsWith("_")) continue;
		if (match.index != null && matchedName && !matchedName.startsWith("_")) {
			const start = match.index;
			const end = start + match[0].length;
			results.push({
				rawName: matchedName,
				replace: (resolved) => s.overwrite(start, end, resolved)
			});
		}
	}
	return results;
}
//#endregion
//#region src/core/transformer.ts
const debug$1 = createDebug("unplugin-vue-components:transformer");
function transformer(ctx) {
	return async (code, id, path) => {
		ctx.searchGlob();
		const sfcPath = ctx.normalizePath(path);
		debug$1(sfcPath);
		const s = new MagicString(code);
		await transformComponent(code, s, ctx, sfcPath);
		if (ctx.options.directives) await transformDirective(code, s, ctx, sfcPath);
		s.prepend(DISABLE_COMMENT);
		const result = { code: s.toString() };
		if (ctx.sourcemap) result.map = s.generateMap({
			source: id,
			includeContent: true,
			hires: "boundary"
		});
		return result;
	};
}
//#endregion
//#region src/core/context.ts
const debug = {
	components: createDebug("unplugin-vue-components:context:components"),
	search: createDebug("unplugin-vue-components:context:search"),
	hmr: createDebug("unplugin-vue-components:context:hmr"),
	declaration: createDebug("unplugin-vue-components:declaration"),
	env: createDebug("unplugin-vue-components:env")
};
var Context = class {
	rawOptions;
	options;
	transformer;
	_componentPaths = /* @__PURE__ */ new Set();
	_componentNameMap = {};
	_componentUsageMap = {};
	_componentCustomMap = {};
	_directiveCustomMap = {};
	_prunedCustomDeclarations = /* @__PURE__ */ new Map();
	_declarationPruners = /* @__PURE__ */ new Set();
	_removeUnused = false;
	_server;
	root = process.cwd();
	sourcemap = true;
	alias = {};
	dumpComponentsInfoPath;
	constructor(rawOptions) {
		this.rawOptions = rawOptions;
		this.options = resolveOptions(rawOptions, this.root);
		this.sourcemap = rawOptions.sourcemap ?? true;
		this.generateDeclaration = throttle(500, this._generateDeclaration.bind(this), { noLeading: false });
		this._removeUnused = this.options.syncMode !== "append";
		if (this.options.dumpComponentsInfo) {
			const dumpComponentsInfo = this.options.dumpComponentsInfo === true ? "./.components-info.json" : this.options.dumpComponentsInfo ?? false;
			this.dumpComponentsInfoPath = dumpComponentsInfo;
			this.generateComponentsJson = throttle(500, this._generateComponentsJson.bind(this), { noLeading: false });
		}
		this.transformer = transformer(this);
	}
	setRoot(root, resolveSymlinks) {
		debug.env("root", root);
		this.root = root;
		this.options = resolveOptions(this.rawOptions, this.root, resolveSymlinks);
	}
	transform(code, id) {
		const { path, query } = parseId(id);
		return this.transformer(code, id, path, query);
	}
	setupViteServer(server) {
		if (this._server === server) return;
		this._server = server;
		this._removeUnused = this.options.syncMode === "overwrite";
		this.setupWatcher(server.watcher);
	}
	setupWatcher(watcher) {
		const { globs, globsExclude } = this.options;
		this._removeUnused = this.options.syncMode === "overwrite";
		watcher.on("unlink", (path) => {
			if (!matchGlobs(path, globs) || (globsExclude?.length && matchGlobs(path, globsExclude))) return;
			path = slash(path);
			this.removeComponents(path);
			this.onUpdate(path);
		});
		watcher.on("add", (path) => {
			if (!matchGlobs(path, globs) || (globsExclude?.length && matchGlobs(path, globsExclude))) return;
			path = slash(path);
			this.addComponents(path);
			this.onUpdate(path);
		});
	}
	/**
	* start watcher for webpack
	*/
	setupWatcherWebpack(watcher, emitUpdate) {
		const { globs, globsExclude } = this.options;
		this._removeUnused = this.options.syncMode === "overwrite";
		watcher.on("unlink", (path) => {
			if (!matchGlobs(path, globs) || (globsExclude?.length && matchGlobs(path, globsExclude))) return;
			path = slash(path);
			this.removeComponents(path);
			emitUpdate(path, "unlink");
		});
		watcher.on("add", (path) => {
			if (!matchGlobs(path, globs) || (globsExclude?.length && matchGlobs(path, globsExclude))) return;
			path = slash(path);
			this.addComponents(path);
			emitUpdate(path, "add");
		});
	}
	/**
	* Record the usage of components
	* @param path
	* @param paths paths of used components
	*/
	updateUsageMap(path, paths) {
		if (!this._componentUsageMap[path]) this._componentUsageMap[path] = /* @__PURE__ */ new Set();
		paths.forEach((p) => {
			this._componentUsageMap[path].add(p);
		});
	}
	addComponents(paths) {
		debug.components("add", paths);
		const size = this._componentPaths.size;
		toArray(paths).forEach((p) => this._componentPaths.add(p));
		if (this._componentPaths.size !== size) {
			this.updateComponentNameMap();
			return true;
		}
		return false;
	}
	addCustomComponents(info) {
		if (info.as) {
			this._prunedCustomDeclarations.delete(info.as);
			this._componentCustomMap[info.as] = info;
		}
	}
	removeCustomComponents(entries) {
		let changed = false;
		toArray(entries).forEach((entry) => {
			const name = typeof entry === "string" ? entry : entry?.name;
			const from = typeof entry === "string" ? void 0 : entry?.from;
			if (!name) return;
			if (name in this._componentCustomMap && (!from || this._componentCustomMap[name]?.from === from)) {
				delete this._componentCustomMap[name];
				changed = true;
			}
			let prunedFroms = this._prunedCustomDeclarations.get(name);
			if (!prunedFroms) {
				prunedFroms = /* @__PURE__ */ new Set();
				this._prunedCustomDeclarations.set(name, prunedFroms);
			}
			const targetKey = from ?? null;
			if (!prunedFroms.has(targetKey)) {
				prunedFroms.add(targetKey);
				changed = true;
			}
		});
		if (changed) {
			this.generateDeclaration();
			this.generateComponentsJson();
		}
	}
	addDeclarationPruner(pruner) {
		if (typeof pruner === "function") this._declarationPruners.add(pruner);
	}
	addCustomDirectives(info) {
		if (info.as) this._directiveCustomMap[info.as] = info;
	}
	removeComponents(paths) {
		debug.components("remove", paths);
		const size = this._componentPaths.size;
		toArray(paths).forEach((p) => this._componentPaths.delete(p));
		if (this._componentPaths.size !== size) {
			this.updateComponentNameMap();
			return true;
		}
		return false;
	}
	onUpdate(path) {
		this.generateDeclaration();
		this.generateComponentsJson();
		if (!this._server) return;
		const payload = {
			type: "update",
			updates: []
		};
		const timestamp = Date.now();
		const name = pascalCase(getNameFromFilePath(path, this.options));
		Object.entries(this._componentUsageMap).forEach(([key, values]) => {
			if (values.has(name)) {
				const r = `/${slash(relative(this.root, key))}`;
				payload.updates.push({
					acceptedPath: r,
					path: r,
					timestamp,
					type: "js-update"
				});
			}
		});
		if (payload.updates.length) this._server.ws.send(payload);
	}
	updateComponentNameMap() {
		this._componentNameMap = {};
		// Valaxy roots are ordered core -> theme -> addons -> user. Filesystem walk
		// order must not decide which component wins, including after HMR updates.
		const paths = Array.from(this._componentPaths);
		const priorities = new Map(paths.map((path) => [path, this.options.globs.findIndex((glob) => matchGlobs(path, [glob]))]));
		paths.sort((a, b) => priorities.get(a) - priorities.get(b) || a.localeCompare(b)).forEach((path) => {
			const fileName = getNameFromFilePath(path, this.options);
			const name = this.options.prefix ? `${pascalCase(this.options.prefix)}${pascalCase(fileName)}` : pascalCase(fileName);
			if (isExclude(name, this.options.excludeNames)) {
				debug.components("exclude", name);
				return;
			}
			if (this._componentNameMap[name] && !this.options.allowOverrides) {
				console.warn(`[unplugin-vue-components] component "${name}"(${path}) has naming conflicts with other components, ignored.`);
				return;
			}
			this._componentNameMap[name] = {
				as: name,
				from: path
			};
		});
		for (const name of Object.keys(this._componentNameMap)) {
			delete this._componentCustomMap[name];
			this._prunedCustomDeclarations.delete(name);
		}
	}
	async findComponent(name, type, excludePaths = []) {
		let info = this._componentNameMap[name];
		if (info && !excludePaths.includes(info.from) && !excludePaths.includes(info.from.slice(1))) return info;
		for (const resolver of this.options.resolvers) {
			if (resolver.type !== type) continue;
			const result = await resolver.resolve(type === "directive" ? name.slice(1) : name);
			if (!result) continue;
			if (typeof result === "string") info = {
				as: name,
				from: result
			};
			else info = {
				as: name,
				...normalizeComponentInfo(result)
			};
			if (type === "component") this.addCustomComponents(info);
			else if (type === "directive") this.addCustomDirectives(info);
			return info;
		}
	}
	normalizePath(path) {
		return resolveAlias(path, this.viteConfig?.resolve?.alias || this.viteConfig?.alias || []);
	}
	relative(path) {
		if (path.startsWith("/") && !path.startsWith(this.root)) return slash(path.slice(1));
		return slash(relative(this.root, path));
	}
	_searched = false;
	/**
	* This search for components in with the given options.
	* Will be called multiple times to ensure file loaded,
	* should normally run only once.
	*/
	searchGlob() {
		if (this._searched) return;
		searchComponents(this);
		debug.search(this._componentNameMap);
		this._searched = true;
	}
	_generateDeclaration(removeUnused = this._removeUnused) {
		if (!this.options.dts) return;
		debug.declaration("generating dts");
		return writeDeclaration(this, this.options.dts, removeUnused);
	}
	generateDeclaration(removeUnused = this._removeUnused) {
		this._generateDeclaration(removeUnused);
	}
	_generateComponentsJson(removeUnused = this._removeUnused) {
		if (!Object.keys(this._componentNameMap).length) return;
		debug.components("generating components-info");
		return writeComponentsJson(this, removeUnused);
	}
	generateComponentsJson(removeUnused = this._removeUnused) {
		this._generateComponentsJson(removeUnused);
	}
	get componentNameMap() {
		return this._componentNameMap;
	}
	get componentUsageMap() {
		return this._componentUsageMap;
	}
	get componentCustomMap() {
		return this._componentCustomMap;
	}
	get directiveCustomMap() {
		return this._directiveCustomMap;
	}
};
//#endregion
//#region src/core/unplugin.ts
const PLUGIN_NAME = "unplugin:webpack";
function matchesViteAlias(pattern, importee) {
	if (pattern instanceof RegExp) {
		const re = pattern.global || pattern.sticky
			? new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ""))
			: pattern;
		return re.test(importee);
	}
	if (typeof pattern !== "string" || !pattern || importee.length < pattern.length) return false;
	if (importee === pattern) return true;
	const prefix = pattern.endsWith("/") ? pattern : `${pattern}/`;
	return importee.startsWith(prefix);
}
function resolveViteAliasPath(filepath, alias) {
	const entries = Array.isArray(alias)
		? alias
		: alias && typeof alias === "object"
			? Object.entries(alias).map(([find, replacement]) => ({ find, replacement }))
			: [];
	for (const entry of entries) {
		if (!entry) continue;
		const { find, replacement, customResolver } = entry;
		if (!matchesViteAlias(find, filepath)) continue;
		if (customResolver || typeof replacement !== "string") return null;
		if (find instanceof RegExp) {
			const re = find.global || find.sticky
				? new RegExp(find.source, find.flags.replace(/[gy]/g, ""))
				: find;
			return filepath.replace(re, replacement);
		}
		return replacement + filepath.slice(find.length);
	}
	return filepath;
}
var unplugin_default = createUnplugin((options = {}) => {
	const filter = createFilter(options.include || [
		/\.vue$/,
		/\.vue\?vue/,
		/\.vue\.[tj]sx?\?vue/,
		/\.vue\?v=/
	], options.exclude || [
		/[\\/]node_modules[\\/]/,
		/[\\/]\.git[\\/]/,
		/[\\/]\.nuxt[\\/]/
	]);
	const ctx = new Context(options);
	return {
		name: "unplugin-vue-components",
		enforce: "post",
		api: {
			async findComponent(name, filename) {
				return await ctx.findComponent(name, "component", filename ? [filename] : []);
			},
			getComponentNameMap() {
				ctx.searchGlob();
				return ctx.componentNameMap;
			},
			getComponentUsageMap() {
				return ctx.componentUsageMap;
			},
			getComponentCustomMap() {
				return ctx.componentCustomMap;
			},
			removeCustomComponents(names) {
				ctx.removeCustomComponents(names);
			},
			addDeclarationPruner(pruner) {
				ctx.addDeclarationPruner(pruner);
			},
			getOptions() {
				return {
					...ctx.options,
					root: ctx.root
				};
			},
			matchesComponentGlob(path) {
				const { globs, globsExclude } = ctx.options;
				return matchGlobs(path, globs) && !(globsExclude?.length && matchGlobs(path, globsExclude));
			},
			resolveImportPath(importPath) {
				return resolveViteAliasPath(importPath, ctx.viteConfig?.resolve?.alias || ctx.viteConfig?.alias || []);
			},
			stringifyDeclaration(filepath, info) {
				return stringifyComponentInfo(filepath, info, ctx.options.importPathTransform)?.[1];
			},
			isExcludedName(name) {
				return isExclude(name, ctx.options.excludeNames);
			},
			getComponentNameFromPath(filePath) {
				const fileName = getNameFromFilePath(filePath, ctx.options);
				return ctx.options.prefix ? `${pascalCase(ctx.options.prefix)}${pascalCase(fileName)}` : pascalCase(fileName);
			},
			stringifyImport(info) {
				return stringifyComponentImport(info, ctx);
			}
		},
		transformInclude(id) {
			return filter(id);
		},
		async transform(code, id) {
			if (!shouldTransform(code)) return null;
			try {
				const result = await ctx.transform(code, id);
				ctx.generateDeclaration();
				ctx.generateComponentsJson();
				return result;
			} catch (e) {
				this.error(e);
			}
		},
		vite: {
			async configResolved(config) {
				ctx.setRoot(config.root, !config.resolve.preserveSymlinks);
				ctx.viteConfig = config;
				ctx.sourcemap = true;
				if (ctx.options.dts) {
					ctx.searchGlob();
					if (!existsSync(ctx.options.dts)) ctx.generateDeclaration();
					else if (ctx._declarationPruners.size > 0) await ctx._generateDeclaration(ctx.options.syncMode === "overwrite");
				}
				if (ctx.options.dumpComponentsInfo && ctx.dumpComponentsInfoPath) {
					if (!existsSync(ctx.dumpComponentsInfoPath)) ctx.generateComponentsJson();
				}
				if (config.build.watch && config.command === "build") ctx.setupWatcher(chokidar.watch(await glob(ctx.options.globs)));
			},
			configureServer(server) {
				ctx.setupViteServer(server);
			}
		},
		webpack(compiler) {
			let watcher;
			let fileDepQueue = [];
			compiler.hooks.watchRun.tapPromise(PLUGIN_NAME, async () => {
				if (!watcher && compiler.watching) {
					watcher = compiler.watching;
					ctx.setupWatcherWebpack(chokidar.watch(await glob(ctx.options.globs)), (path, type) => {
						fileDepQueue.push({
							path,
							type
						});
						process.nextTick(() => {
							watcher.invalidate();
						});
					});
				}
			});
			compiler.hooks.compilation.tap(PLUGIN_NAME, (compilation) => {
				if (fileDepQueue.length) {
					fileDepQueue.forEach(({ path, type }) => {
						if (type === "unlink") compilation.fileDependencies.delete(path);
						else compilation.fileDependencies.add(path);
					});
					fileDepQueue = [];
				}
			});
		}
	};
});
//#endregion
export { unplugin_default as t };
