один глобальный `zustand/vanilla` store как межмодульный контракт, Zustand-mfe читает его напрямую через `useStore`, а RTK-mfe подключается через bridge и при желании держит локальную redux-проекцию. `createStore` в Zustand предназначен именно для standalone store без React, `useStore` умеет использовать vanilla store в React, а React-Redux по-прежнему ожидает свой store через `<Provider>`. [zustand.docs.pmnd](https://zustand.docs.pmnd.rs/reference/hooks/use-store.html)

## Структура

Host должен экспортировать именно **instance** store, а не функцию `createGlobalStore`, иначе разные remotes легко создадут разные экземпляры и “глобальность” сломается. В Module Federation shared-настройка нужна, чтобы общие зависимости переиспользовались, а `singleton: true` гарантирует одну копию shared dependency в scope. [module-federation](https://module-federation.io/configure/shared)

```ts
// host/src/shared/global-store.ts
import { createStore } from 'zustand/vanilla';

export type GlobalState = {
  authToken: string | null;
  userId: string | null;
  theme: 'light' | 'dark';
  flags: Record<string, boolean>;

  setAuthToken: (value: string | null) => void;
  setUserId: (value: string | null) => void;
  setTheme: (value: 'light' | 'dark') => void;
  setFlag: (name: string, value: boolean) => void;
};

export const globalStore = createStore<GlobalState>()((set) => ({
  authToken: null,
  userId: null,
  theme: 'light',
  flags: {},

  setAuthToken: (authToken) => set({ authToken }),
  setUserId: (userId) => set({ userId }),
  setTheme: (theme) => set({ theme }),
  setFlag: (name, value) =>
    set((state) => ({
      flags: { ...state.flags, [name]: value },
    })),
}));
```

## Module Federation

Экспортируй store из host через `exposes`, а в `shared` как минимум зафиксируй singleton для `react`, `react-dom`, `zustand`; иначе можно получить дубли зависимостей и странное поведение на границе микрофронтов. Документация Module Federation прямо описывает `shared` и `singleton` как механизм reuse одной версии зависимости. [nx](https://nx.dev/docs/kb/manage-library-versions-with-module-federation)

```ts
// host/module-federation.config.ts
export default {
  name: 'host',
  exposes: {
    './global-store': './src/shared/global-store.ts',
  },
  shared: {
    react: { singleton: true, requiredVersion: '^18 || ^19' },
    'react-dom': { singleton: true, requiredVersion: '^18 || ^19' },
    zustand: { singleton: true },
  },
};
```

```ts
// remote/module-federation.config.ts
export default {
  name: 'orders',
  remotes: {
    host: 'host@http://localhost:3000/mf-manifest.json',
  },
  shared: {
    react: { singleton: true, requiredVersion: '^18 || ^19' },
    'react-dom': { singleton: true, requiredVersion: '^18 || ^19' },
    zustand: { singleton: true },
  },
};
```

Если часть микрофронтов живет на RTK, `@reduxjs/toolkit` и `react-redux` можно **не** шарить глобально как обязательный shared runtime-контракт; им достаточно жить локально внутри RTK-модулей, пока общий межмодульный слой остается библиотечно-нейтральным. Это хорошо согласуется с твоим курсом “минимум shared, максимум автономии”. [perplexity](https://www.perplexity.ai/search/10cf18ba-b92d-4490-8337-3b32846c5dcb)

## Zustand adapter

Для zustand-микрофронта это официальный и самый чистый путь: импортировать vanilla store и читать его через `useStore(store, selector)`. Документация Zustand прямо показывает, что `useStore` — это React hook для vanilla store. [zustand.docs.pmnd](https://zustand.docs.pmnd.rs/reference/index)

```ts
// mfe-zustand/src/global/use-global.ts
import { useStore } from 'zustand';
import { globalStore } from 'host/global-store';

export const useAuthToken = () => useStore(globalStore, (s) => s.authToken);
export const useUserId = () => useStore(globalStore, (s) => s.userId);
export const useTheme = () => useStore(globalStore, (s) => s.theme);
export const useFlag = (name: string) =>
  useStore(globalStore, (s) => s.flags[name] ?? false);
```

```ts
// mfe-zustand/src/features/profile/ProfileGate.tsx
import { useAuthToken, useTheme } from '../../global/use-global';

export function ProfileGate() {
  const token = useAuthToken();
  const theme = useTheme();

  if (!token) return <div>Unauthorized</div>;

  return <section data-theme={theme}>Profile module</section>;
}
```

Если нужно менять общее состояние из zustand-mfe, просто вызывай actions у `globalStore.getState()`. Это безопасно, потому что `createStore` возвращает полноценный API store object. [github](https://github.com/pmndrs/zustand)

```ts
import { globalStore } from 'host/global-store';

globalStore.getState().setTheme('dark');
globalStore.getState().setAuthToken('jwt-token');
```

## RTK adapter

React-Redux ожидает redux store через `<Provider>`, поэтому RTK-микрофронту удобнее оставить свой локальный redux store и синхронизировать с глобальным vanilla store через subscribe bridge. Это позволяет RTK-команде продолжать работать привычно через selectors и slices, не ломая архитектуру. [react-redux.js](https://react-redux.js.org/api/provider)

```ts
// mfe-rtk/src/app/globalSlice.ts
import { createSlice, PayloadAction } from '@reduxjs/toolkit';

type GlobalProjectionState = {
  authToken: string | null;
  userId: string | null;
  theme: 'light' | 'dark';
  flags: Record<string, boolean>;
};

const initialState: GlobalProjectionState = {
  authToken: null,
  userId: null,
  theme: 'light',
  flags: {},
};

export const globalProjectionSlice = createSlice({
  name: 'globalProjection',
  initialState,
  reducers: {
    synced: (_, action: PayloadAction<GlobalProjectionState>) => action.payload,
  },
});

export const { synced } = globalProjectionSlice.actions;
export const globalProjectionReducer = globalProjectionSlice.reducer;
```

```ts
// mfe-rtk/src/app/store.ts
import { configureStore } from '@reduxjs/toolkit';
import { globalProjectionReducer } from './globalSlice';

export const store = configureStore({
  reducer: {
    globalProjection: globalProjectionReducer,
  },
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
```

```ts
// mfe-rtk/src/app/init-global-bridge.ts
import { globalStore } from 'host/global-store';
import { store } from './store';
import { synced } from './globalSlice';

export function initGlobalBridge() {
  const pushSnapshot = () => {
    const state = globalStore.getState();
    store.dispatch(
      synced({
        authToken: state.authToken,
        userId: state.userId,
        theme: state.theme,
        flags: state.flags,
      })
    );
  };

  pushSnapshot();
  const unsubscribe = globalStore.subscribe(pushSnapshot);

  return unsubscribe;
}
```

```ts
// mfe-rtk/src/bootstrap.tsx
import React from 'react';
import ReactDOM from 'react-dom/client';
import { Provider } from 'react-redux';
import { store } from './app/store';
import { initGlobalBridge } from './app/init-global-bridge';
import { App } from './App';

initGlobalBridge();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <Provider store={store}>
    <App />
  </Provider>
);
```

Так RTK-модуль получает локальный redux-compatible state, но source of truth для shared данных все равно один. [react-redux.js](https://react-redux.js.org/api/provider)

## Правила границы

Правила:

- В `globalStore` попадает только cross-MFE state: auth, theme, flags, tenant, shell context. [perplexity](https://www.perplexity.ai/search/10cf18ba-b92d-4490-8337-3b32846c5dcb)
- В `globalStore` не попадают server cache, form state, wizard state, таблицы и фильтры бизнес-модуля. [perplexity](https://www.perplexity.ai/search/b71f2654-c0ba-4f3b-a38c-9ee14a9d5f97)
- Zustand-mfe читает `globalStore` напрямую через `useStore`. [zustand.docs.pmnd](https://zustand.docs.pmnd.rs/reference/hooks/use-store.html)
- RTK-mfe читает `globalStore` через bridge в локальный redux slice. [react-redux.js](https://react-redux.js.org/api/provider)
- Никто кроме host/shared-пакета не создает новый instance глобального store. [module-federation](https://module-federation.io/configure/shared)
- Если нужен write-access, actions вызываются через `globalStore.getState().actionName(...)`, а не прямым `setState` из remotes, чтобы API был контролируемым. [github](https://github.com/pmndrs/zustand)
