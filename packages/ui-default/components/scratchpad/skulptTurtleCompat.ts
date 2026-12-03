const SCREEN_MODULE_ALIASES = [
  'addshape',
  'bgcolor',
  'bgpic',
  'clearscreen',
  'exitonclick',
  'getshapes',
  'listen',
  'onkey',
  'onscreenclick',
  'ontimer',
  'register_shape',
  'resetscreen',
  'setup',
  'setworldcoordinates',
  'turtles',
] as const;

function extractKwargs(Sk: any, kwargs: any[]): Record<string, any> {
  const map: Record<string, any> = {};
  if (!Array.isArray(kwargs)) return map;
  for (let i = 0; i + 1 < kwargs.length; i += 2) {
    const key = typeof kwargs[i] === 'string' ? kwargs[i] : Sk.ffi?.remapToJs?.(kwargs[i]);
    if (typeof key === 'string') map[key] = kwargs[i + 1];
  }
  return map;
}

function makeKwargsFunc(Sk: any, impl: (kwargs: any[], args: any[]) => any) {
  const fn: any = function (kwargs: any[], ...args: any[]) {
    return impl(kwargs, args);
  };
  fn.co_kwargs = 1;
  return new Sk.builtin.func(fn);
}

function invokeScreenMethod(Sk: any, ScreenCls: any, methodName: string, args: any[], kwargs?: any[]) {
  const screen = Sk.misceval.callsimArray(ScreenCls, []);
  const bound = Sk.abstr.gattr(screen, new Sk.builtin.str(methodName));
  return Sk.misceval.callsimOrSuspendArray(bound, args, kwargs && kwargs.length ? kwargs : undefined);
}

function makeScreensizeFunc(Sk: any, ScreenCls: any, hasSelf: boolean) {
  return makeKwargsFunc(Sk, (kwargs, rawArgs) => {
    const args = hasSelf ? rawArgs.slice(1) : rawArgs;
    const screen = hasSelf && rawArgs.length > 0 ? rawArgs[0] : Sk.misceval.callsimArray(ScreenCls, []);
    const kw = extractKwargs(Sk, kwargs);
    const bg = args[2] !== undefined ? args[2] : kw.bg;
    if (bg !== undefined && bg !== Sk.builtin.none.none$) {
      const bgAttr = Sk.abstr.gattr(screen, new Sk.builtin.str('bgcolor'));
      Sk.misceval.callsimOrSuspendArray(bgAttr, [bg]);
    }
    const widthAttr = Sk.abstr.gattr(screen, new Sk.builtin.str('window_width'));
    const heightAttr = Sk.abstr.gattr(screen, new Sk.builtin.str('window_height'));
    const width = Sk.misceval.callsimArray(widthAttr, []);
    const height = Sk.misceval.callsimArray(heightAttr, []);
    return new Sk.builtin.tuple([width, height]);
  });
}

function makeTextInputFunc(Sk: any, hasSelf: boolean, asNumber: boolean) {
  return makeKwargsFunc(Sk, (kwargs, rawArgs) => {
    const args = hasSelf ? rawArgs.slice(1) : rawArgs;
    const kw = extractKwargs(Sk, kwargs);
    const titleVal = args[0] !== undefined ? args[0] : kw.title;
    const promptVal = args[1] !== undefined ? args[1] : kw.prompt;
    const defaultVal = asNumber ? (args[2] !== undefined ? args[2] : kw.default) : undefined;
    const title = titleVal !== undefined && titleVal !== Sk.builtin.none.none$ ? String(Sk.ffi.remapToJs(titleVal)) : '';
    const prompt = promptVal !== undefined && promptVal !== Sk.builtin.none.none$ ? String(Sk.ffi.remapToJs(promptVal)) : '';
    const defaultStr = defaultVal !== undefined && defaultVal !== Sk.builtin.none.none$ ? String(Sk.ffi.remapToJs(defaultVal)) : '';
    const message = title && prompt ? `${title}\n${prompt}` : (prompt || title);
    const raw = typeof window !== 'undefined' && typeof window.prompt === 'function'
      ? window.prompt(message, defaultStr)
      : null;
    if (raw === null) return Sk.builtin.none.none$;
    if (!asNumber) return new Sk.builtin.str(raw);
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return Sk.builtin.none.none$;
    return new Sk.builtin.float_(parsed);
  });
}

function makeSetupFunc(Sk: any, ScreenCls: any, originalSetup: any, hasSelf: boolean) {
  return makeKwargsFunc(Sk, (kwargs, rawArgs) => {
    const args = hasSelf ? rawArgs.slice(1) : rawArgs;
    const screen = hasSelf && rawArgs.length > 0 ? rawArgs[0] : Sk.misceval.callsimArray(ScreenCls, []);
    const kw = extractKwargs(Sk, kwargs);
    const width = args[0] !== undefined ? args[0] : kw.width;
    const height = args[1] !== undefined ? args[1] : kw.height;
    const startx = args[2] !== undefined ? args[2] : kw.startx;
    const starty = args[3] !== undefined ? args[3] : kw.starty;
    const posArgs: any[] = [];
    if (starty !== undefined) {
      posArgs.push(
        width ?? Sk.builtin.none.none$,
        height ?? Sk.builtin.none.none$,
        startx ?? Sk.builtin.none.none$,
        starty,
      );
    } else if (startx !== undefined) {
      posArgs.push(width ?? Sk.builtin.none.none$, height ?? Sk.builtin.none.none$, startx);
    } else if (height !== undefined) {
      posArgs.push(width ?? Sk.builtin.none.none$, height);
    } else if (width !== undefined) {
      posArgs.push(width);
    }
    return Sk.misceval.callsimOrSuspendArray(originalSetup, [screen, ...posArgs]);
  });
}

/**
 * Patch Skulpt's `turtle` module after import so standard CPython module-level
 * Screen functions (such as `turtle.bgcolor`, `turtle.setup`, `turtle.exitonclick`,
 * `turtle.screensize`, `turtle.onscreenclick`, `turtle.ontimer`, etc.) work
 * identically to desktop Python.
 */
export function patchSkulptTurtleModule(Sk: any, turtleModule: any): void {
  const dict = turtleModule?.$d;
  if (!dict) return;

  if (dict.Turtle && !dict.Pen) {
    dict.Pen = dict.Turtle;
  }

  const ScreenCls = dict.Screen;
  if (!ScreenCls) return;
  const screenDict = ScreenCls.prototype;

  // Normalize keyword arguments for Screen.setup(width=..., height=..., startx=..., starty=...)
  if (screenDict?.setup && !(screenDict.setup as any).__dtojPatchedSetup) {
    const originalSetup = screenDict.setup;
    const patchedScreenSetup = makeSetupFunc(Sk, ScreenCls, originalSetup, true);
    (patchedScreenSetup as any).__dtojPatchedSetup = true;
    screenDict.setup = patchedScreenSetup;
    if (!dict.setup) {
      dict.setup = makeSetupFunc(Sk, ScreenCls, originalSetup, false);
    }
  }

  // Bind missing Screen methods onto the module level (e.g. turtle.bgcolor)
  for (const methodName of SCREEN_MODULE_ALIASES) {
    if (dict[methodName]) continue;
    if (!screenDict?.[methodName]) continue;
    dict[methodName] = makeKwargsFunc(Sk, (kwargs, args) => invokeScreenMethod(Sk, ScreenCls, methodName, args, kwargs));
  }

  // Standard CPython key-event aliases on both Screen and module level
  for (const alias of ['onkeypress', 'onkeyrelease'] as const) {
    if (screenDict?.onkey) {
      if (!screenDict[alias]) screenDict[alias] = screenDict.onkey;
      if (!dict[alias]) {
        dict[alias] = makeKwargsFunc(Sk, (kwargs, args) => invokeScreenMethod(Sk, ScreenCls, 'onkey', args, kwargs));
      }
    }
  }

  // Allow screen.colormode(...) in addition to turtle.colormode(...)
  if (dict.colormode && screenDict && !screenDict.colormode) {
    screenDict.colormode = makeKwargsFunc(Sk, (kwargs, rawArgs) => {
      const args = rawArgs.slice(1);
      return Sk.misceval.callsimOrSuspendArray(dict.colormode, args, kwargs.length ? kwargs : undefined);
    });
  }

  // Provide screensize / textinput / numinput on both Screen and module level
  if (screenDict && !screenDict.screensize) {
    screenDict.screensize = makeScreensizeFunc(Sk, ScreenCls, true);
  }
  if (!dict.screensize) {
    dict.screensize = makeScreensizeFunc(Sk, ScreenCls, false);
  }
  if (screenDict && !screenDict.textinput) {
    screenDict.textinput = makeTextInputFunc(Sk, true, false);
  }
  if (!dict.textinput) {
    dict.textinput = makeTextInputFunc(Sk, false, false);
  }
  if (screenDict && !screenDict.numinput) {
    screenDict.numinput = makeTextInputFunc(Sk, true, true);
  }
  if (!dict.numinput) {
    dict.numinput = makeTextInputFunc(Sk, false, true);
  }
}
