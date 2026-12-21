// Readable names for local workspaces (spec 0021, "Identify a workspace").
// A pure module: the store and creation code decide which names are taken.
import { DomainError } from "./domain.js";

/** The 118 named chemical elements, in atomic-number order: [name, symbol]. */
export const ELEMENTS: readonly (readonly [string, string])[] = [
  ["Hydrogen", "H"],
  ["Helium", "He"],
  ["Lithium", "Li"],
  ["Beryllium", "Be"],
  ["Boron", "B"],
  ["Carbon", "C"],
  ["Nitrogen", "N"],
  ["Oxygen", "O"],
  ["Fluorine", "F"],
  ["Neon", "Ne"],
  ["Sodium", "Na"],
  ["Magnesium", "Mg"],
  ["Aluminium", "Al"],
  ["Silicon", "Si"],
  ["Phosphorus", "P"],
  ["Sulfur", "S"],
  ["Chlorine", "Cl"],
  ["Argon", "Ar"],
  ["Potassium", "K"],
  ["Calcium", "Ca"],
  ["Scandium", "Sc"],
  ["Titanium", "Ti"],
  ["Vanadium", "V"],
  ["Chromium", "Cr"],
  ["Manganese", "Mn"],
  ["Iron", "Fe"],
  ["Cobalt", "Co"],
  ["Nickel", "Ni"],
  ["Copper", "Cu"],
  ["Zinc", "Zn"],
  ["Gallium", "Ga"],
  ["Germanium", "Ge"],
  ["Arsenic", "As"],
  ["Selenium", "Se"],
  ["Bromine", "Br"],
  ["Krypton", "Kr"],
  ["Rubidium", "Rb"],
  ["Strontium", "Sr"],
  ["Yttrium", "Y"],
  ["Zirconium", "Zr"],
  ["Niobium", "Nb"],
  ["Molybdenum", "Mo"],
  ["Technetium", "Tc"],
  ["Ruthenium", "Ru"],
  ["Rhodium", "Rh"],
  ["Palladium", "Pd"],
  ["Silver", "Ag"],
  ["Cadmium", "Cd"],
  ["Indium", "In"],
  ["Tin", "Sn"],
  ["Antimony", "Sb"],
  ["Tellurium", "Te"],
  ["Iodine", "I"],
  ["Xenon", "Xe"],
  ["Caesium", "Cs"],
  ["Barium", "Ba"],
  ["Lanthanum", "La"],
  ["Cerium", "Ce"],
  ["Praseodymium", "Pr"],
  ["Neodymium", "Nd"],
  ["Promethium", "Pm"],
  ["Samarium", "Sm"],
  ["Europium", "Eu"],
  ["Gadolinium", "Gd"],
  ["Terbium", "Tb"],
  ["Dysprosium", "Dy"],
  ["Holmium", "Ho"],
  ["Erbium", "Er"],
  ["Thulium", "Tm"],
  ["Ytterbium", "Yb"],
  ["Lutetium", "Lu"],
  ["Hafnium", "Hf"],
  ["Tantalum", "Ta"],
  ["Tungsten", "W"],
  ["Rhenium", "Re"],
  ["Osmium", "Os"],
  ["Iridium", "Ir"],
  ["Platinum", "Pt"],
  ["Gold", "Au"],
  ["Mercury", "Hg"],
  ["Thallium", "Tl"],
  ["Lead", "Pb"],
  ["Bismuth", "Bi"],
  ["Polonium", "Po"],
  ["Astatine", "At"],
  ["Radon", "Rn"],
  ["Francium", "Fr"],
  ["Radium", "Ra"],
  ["Actinium", "Ac"],
  ["Thorium", "Th"],
  ["Protactinium", "Pa"],
  ["Uranium", "U"],
  ["Neptunium", "Np"],
  ["Plutonium", "Pu"],
  ["Americium", "Am"],
  ["Curium", "Cm"],
  ["Berkelium", "Bk"],
  ["Californium", "Cf"],
  ["Einsteinium", "Es"],
  ["Fermium", "Fm"],
  ["Mendelevium", "Md"],
  ["Nobelium", "No"],
  ["Lawrencium", "Lr"],
  ["Rutherfordium", "Rf"],
  ["Dubnium", "Db"],
  ["Seaborgium", "Sg"],
  ["Bohrium", "Bh"],
  ["Hassium", "Hs"],
  ["Meitnerium", "Mt"],
  ["Darmstadtium", "Ds"],
  ["Roentgenium", "Rg"],
  ["Copernicium", "Cn"],
  ["Nihonium", "Nh"],
  ["Flerovium", "Fl"],
  ["Moscovium", "Mc"],
  ["Livermorium", "Lv"],
  ["Tennessine", "Ts"],
  ["Oganesson", "Og"],
];

/**
 * Once every element is taken in a repository, names continue as numbered
 * rounds ("Silver 2" on `argent/silver-2`). The bound keeps the search finite.
 */
export const MAX_ROUND = 99;
export const NAME_MAX_LENGTH = 40;

/** The fixed identity a workspace receives at creation; rename never changes it. */
export interface ElementName {
  /** Branch suffix: `silver`, or `silver-2` from the second round on. */
  slug: string;
  symbol: string;
  /** The initial display name: `Silver`, or `Silver 2`. */
  name: string;
}

const SLUG = /^([a-z]+)(?:-([2-9]|[1-9][0-9]))?$/;
const bySlug = new Map(
  ELEMENTS.map(([name, symbol]) => [name.toLowerCase(), { name, symbol }]),
);

/** Resolves a stored slug against the fixed table; unknown slugs are refused. */
export function elementName(slug: string): ElementName | undefined {
  const match = SLUG.exec(slug);
  const element = match && bySlug.get(match[1]!);
  if (!match || !element) return undefined;
  const round = match[2] ? Number(match[2]) : 1;
  if (round > MAX_ROUND) return undefined;
  return {
    slug,
    symbol: element.symbol,
    name: round === 1 ? element.name : `${element.name} ${round}`,
  };
}

/**
 * The branch Argent manages for a workspace: from its element when it has
 * one, otherwise the ID-prefix form workspaces received before names existed.
 */
export function managedBranch(id: string, slug: string | undefined): string {
  return slug === undefined ? `argent/${id.slice(0, 8)}` : `argent/${slug}`;
}

/** Whether a branch has the form of one Argent creates, for any workspace. */
export function isArgentBranch(branch: unknown): branch is string {
  if (typeof branch !== "string" || !branch.startsWith("argent/")) return false;
  const slug = branch.slice("argent/".length);
  return /^[a-f0-9]{8}$/.test(slug) || elementName(slug) !== undefined;
}

/**
 * Whether a branch can be one Argent manages for this workspace: its own
 * ID-prefix form, or any element branch. The service checks the exact one.
 */
export function isManagedBranch(id: string, branch: unknown): branch is string {
  if (!isArgentBranch(branch)) return false;
  const slug = branch.slice("argent/".length);
  return slug === id.slice(0, 8) || elementName(slug) !== undefined;
}

/** Comparison key for display names: trimmed, case-insensitive. */
export function nameKey(name: string): string {
  return name.trim().normalize("NFC").toLowerCase();
}

/** Validates a requested display name and returns it trimmed. */
export function validateDisplayName(value: unknown): string {
  if (typeof value !== "string")
    throw new DomainError(400, "Workspace name must be text");
  const name = value.trim().normalize("NFC");
  // Distinct lone surrogates become the same replacement character in SQLite.
  if (/\p{Surrogate}/u.test(name)) {
    throw new DomainError(400, "Workspace name must be valid Unicode");
  }
  if (!name) throw new DomainError(400, "Workspace name cannot be empty");
  if ([...name].length > NAME_MAX_LENGTH)
    throw new DomainError(
      400,
      `Workspace name must be at most ${NAME_MAX_LENGTH} characters`,
    );
  // Control and formatting characters could disguise one name as another.
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name))
    throw new DomainError(
      400,
      "Workspace name cannot contain control characters",
    );
  return name;
}

/**
 * Chooses a name no other workspace uses: neither its display name in this
 * repository nor its branch anywhere. Prefers the earliest round with a free
 * element, picking among the free ones with `random` (for tests, injectable).
 */
export function chooseElementName(
  taken: {
    names: ReadonlySet<string>;
    slugs: ReadonlySet<string>;
  },
  random: () => number = Math.random,
): ElementName {
  for (let round = 1; round <= MAX_ROUND; round++) {
    const free: ElementName[] = [];
    for (const [element] of ELEMENTS) {
      const base = element.toLowerCase();
      const candidate = elementName(round === 1 ? base : `${base}-${round}`)!;
      if (
        !taken.slugs.has(candidate.slug) &&
        !taken.names.has(nameKey(candidate.name))
      )
        free.push(candidate);
    }
    if (free.length)
      return free[
        Math.min(free.length - 1, Math.floor(random() * free.length))
      ]!;
  }
  throw new DomainError(
    409,
    "No unused workspace name remains for this repository, so no workspace was created",
  );
}
