function getCommandExecutor() {
    let instance;
    let executeFunction;

    for (const key in window._yttv) {
        const entry = window._yttv[key];
        if (!entry || typeof entry.getInstance !== 'function') continue;
        try {
            const tempInstance = entry.getInstance();
            if (!tempInstance) continue;
            if (typeof entry.toString === 'function' && entry.toString().includes('ytlrActionRouter')) {
                instance = tempInstance;
                break;
            }
            const proto = Object.getPrototypeOf(tempInstance);
            if (!proto) continue;
            const keys = Object.getOwnPropertyNames(proto);
            let foundFn = null;
            for (const k of keys) {
                if (typeof tempInstance[k] === 'function' && tempInstance[k].toString().includes('ytlrActionRouter')) {
                    foundFn = tempInstance[k];
                    break;
                }
            }
            if (foundFn) {
                executeFunction = foundFn;
                instance = tempInstance;
                break;
            }
        } catch (_) { }
    }

    if (!instance) return;

    if (!executeFunction) {
        try {
            const proto = Object.getPrototypeOf(instance);
            if (proto) {
                const keys = Object.getOwnPropertyNames(proto);
                for (const key of keys) {
                    if (typeof instance[key] === 'function' && instance[key].toString().includes('ytlrActionRouter')) {
                        executeFunction = instance[key];
                        break;
                    }
                }
            }
        } catch (_) { }
    }

    if (!executeFunction) return;

    let commandFunction;
    for (const key in window._yttv) {
        if (window._yttv[key] && typeof window._yttv[key] === 'function' && window._yttv[key].toString().includes('this.actionName')) {
            commandFunction = window._yttv[key];
            break;
        }
    }
    if (!commandFunction) return;
    return {
        executeFunction: executeFunction.bind(instance),
        commandFunction
    };
}

export default getCommandExecutor;