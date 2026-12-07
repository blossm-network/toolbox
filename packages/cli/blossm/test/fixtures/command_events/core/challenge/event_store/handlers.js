const merge = (state, payload) => ({ ...state, ...payload });

export default { answer: merge, note: merge, complete: merge };
