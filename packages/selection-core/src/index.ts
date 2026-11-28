// Grid selection (2D)
export type {
	Anchor,
	SelectionArea,
	Range,
	SelectionGrid,
	GridSelectionPointLike,
	GridSelectionPoint,
	GridSelectionRangeInput,
	GridSelectionRange,
	GridSelectionContext,
} from "./types.js"

export {
	normalizeSelectionArea,
	clampSelectionArea,
	resolveSelectionBounds,
	mergeRanges,
	addRange,
	removeRange,
	isCellSelected,
	rangesFromSelection,
	selectionFromAreas,
	areaContainsCell,
} from "./geometry.js"

export {
	clampGridSelectionPoint,
	createGridSelectionRange,
	normalizeGridSelectionRange,
	createGridSelectionRangeFromInput,
} from "./range.js"

export {
	selectSingleCell,
	extendSelectionToPoint,
	appendSelectionRange,
	setSelectionRanges,
	applySelectionAreas,
	toggleCellSelection,
	clearSelection,
} from "./operations.js"

export {
	resolveSelectionUpdate,
	emptySelectionState,
} from "./update.js"
export type { HeadlessSelectionState, ResolveSelectionUpdateInput, ResolveSelectionUpdateResult } from "./update.js"

// Linear selection (1D)
export {
	normalizeLinearRange,
	mergeLinearRanges,
	addLinearRange,
	removeLinearRange,
	toggleLinearRange,
	resolveLinearSelectionUpdate,
	emptyLinearSelectionState,
	selectLinearIndex,
	extendLinearSelectionToIndex,
	toggleLinearIndex,
	clearLinearSelection,
} from "./linear.js"
export type {
	LinearRange,
	LinearSelectionState,
	ResolveLinearSelectionInput,
	ResolveLinearSelectionResult,
	SelectLinearIndexInput,
	ExtendLinearSelectionInput,
	ToggleLinearIndexInput,
} from "./linear.js"
