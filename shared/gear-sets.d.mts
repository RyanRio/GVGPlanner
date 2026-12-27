export type GearSlotName = "Bandana" | "Bracelet" | "Pin";
export type GearStatKey = "hp" | "attack" | "defense" | "specialAttack" | "specialDefense" | "speed";
export interface TypeGearPieceData { kind: "type"; typeId: number | null }
export interface SkillGearPieceData { kind: "skill"; featherId: string | null; themeIds: number[]; stats: Array<{ stat: GearStatKey; value: number }>; effectIds: number[] }
export type GearPieceData = TypeGearPieceData | SkillGearPieceData;
export type GearSlots = Record<GearSlotName, GearPieceData | null>;
export interface GearSet { id: string; memberSlug: string; name: string; isDefault: boolean; slots: GearSlots; notes: string; updatedAt?: string; /** Read from a report of an attack with this type, not saved as a set. */ reportedTypeId?: number }
/** gearSetId null = the builds' manual numbers for that team. */
export interface TeamGearChoice { memberSlug: string; teamId: string; gearSetId: string | null }
export type GearChoice = { kind: "set"; set: GearSet; via: "team" | "default" | "report" | "gym" | "rotation" } | { kind: "manual"; via: "team" | "none" };
export interface ResolvedGearLike {
  attack: number; specialAttack: number; stats: Record<GearStatKey, number>;
  damageEffects: Array<{ slot: GearSlotName; passiveSkillId: number; name: string; family: "moveDamage" | "syncMoveDamage"; percent: number; condition: Record<string, unknown> }>;
  storedOnly: string[]; trace: string[];
}
/** Structural subset of BattlePlanner's GearCatalog that the labels read. */
export interface GearCatalogLabels {
  skillGear: {
    themes: Record<string, { themeId: number; name: string; category: string }>;
    effects: Record<string, { passiveSkillId: number; name: string; description: string; family: string; percent: number; condition: Record<string, unknown> }>;
    feathers: Array<{ itemId: string; name: string; kind: string }>;
  };
}

export const GEAR_SLOTS: readonly GearSlotName[];
export const GEAR_TYPE_NAMES: readonly string[];
export const GEAR_STATS: ReadonlyArray<{ key: GearStatKey; label: string }>;
export const ENGINE_GEAR_STATS: readonly GearStatKey[];
export function gearStatLabel(stat: string): string;
export function gearTypeName(typeId: number): string;
export function gearTypeId(name: string | null | undefined): number | null;
export function emptyGearSlots(): GearSlots;
export function normalizeGearPiece(raw: unknown): GearPieceData | null;
export function normalizeGearSlots(raw: unknown): GearSlots;
export function newGearSet(memberSlug: string, name?: string): GearSet;
export function copyGearSet(source: GearSet, memberSlug: string, sourceOwner: string): GearSet;
export function gearSetProblems(set: GearSet): string[];
export function gearChoiceFor(input: { sets: readonly GearSet[]; choices: readonly TeamGearChoice[]; memberSlug: string | null; teamId: string | null;
  gymSet?: GearSet | null; gymTypeId?: number | null; manualNumbers?: boolean }): GearChoice;
/** Which gym default a team uses: 30% moves or 30% sync moves under its type's weather, terrain or zone. */
export type GymGearKind = "moves" | "sync";
export interface GymGearTeam { types?: string[]; slots?: ReadonlyArray<{ pairId: string }>; defaultGear?: GymGearKind }
export interface GymGearOptions { leaderTypeId?: number | null; pairTypeId?: (pairId: string) => number | null }
export const GYM_GEAR_KINDS: readonly GymGearKind[];
export const GYM_GEAR_KIND_LABELS: Record<GymGearKind, string>;
export function gymGearSet(typeId: number | null, kind?: GymGearKind): GearSet | null;
export function gymGearTypeId(team: GymGearTeam | null | undefined, options?: GymGearOptions): number | null;
export function teamGymGear(team: GymGearTeam | null | undefined, options?: GymGearOptions): GearSet | null;
export function gearSuitsType(set: Pick<GearSet, "slots">, typeId: number): boolean;
export function teamGearChoice(input: { team: GymGearTeam & { id: string }; sets: readonly GearSet[]; choices: readonly TeamGearChoice[]; memberSlug: string | null;
  manualNumbers?: boolean } & GymGearOptions): GearChoice;
export function gearChoiceText(choice: GearChoice): string;
export function gearMisfits(set: Pick<GearSet, "slots">, pairs: ReadonlyArray<{ typeId: number; themeIds?: readonly number[] }>): Array<{ slot: GearSlotName; reason: "type" | "theme"; typeId?: number }>;
export function teamAttackTypeId(team: { types?: string[] } | null | undefined): number | null;
export function parseGearStats(text: string): Array<{ stat: GearStatKey; value: number }>;
export function gearStatsText(stats: ReadonlyArray<{ stat: string; value: number }>): string;
export function themeName(catalog: GearCatalogLabels | null | undefined, id: number): string;
export function effectName(catalog: GearCatalogLabels | null | undefined, id: number): string;
export function featherName(catalog: GearCatalogLabels | null | undefined, id: string): string;
export function gearPieceText(slot: GearSlotName, piece: GearPieceData | null, catalog: GearCatalogLabels | null | undefined): string;
export function gearSetLines(set: Pick<GearSet, "slots">, catalog: GearCatalogLabels | null | undefined): string[];
export function resolvedGearText(gear: ResolvedGearLike, conditionText?: (condition: Record<string, unknown>) => string): string;
