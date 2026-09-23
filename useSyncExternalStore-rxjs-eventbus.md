# useSyncExternalStore + RxJS EventBus

Да, это хорошо стыкуется: если события хранятся в `ReplaySubject(1)`, то event bus уже ведет себя как внешний store. Для интеграции с React нужны две вещи: стабильный `subscribe` и синхронный `getSnapshot`, который возвращает закэшированное последнее значение для конкретного типа события.

## Идея

`useSyncExternalStore` ожидает следующий контракт:

- `subscribe(listener)` — подписывает React на изменения и возвращает `unsubscribe`
- `getSnapshot()` — синхронно читает текущее состояние
- `getServerSnapshot()` — опционально для SSR

Ключевой момент: пока данные не менялись, `getSnapshot` должен возвращать то же самое значение по `Object.is`. Поэтому snapshot лучше читать не через временную подписку на `ReplaySubject`, а из отдельного кэша.

Раз у `ReplaySubject(1)` уже есть последнее значение, логика получается прямой:

1. При `emit` обновляется внутренний cache.
2. Затем новое значение отправляется в `ReplaySubject`.
3. React через `subscribe` получает уведомление.
4. `useSyncExternalStore` читает актуальное значение через `getSnapshot`.

## Рекомендуемый контракт bus

Если у event bus публично есть только `on(type, cb)`, этого недостаточно для `useSyncExternalStore`, потому что React нужен способ синхронно прочитать текущее значение без подписки.

Поэтому лучше явно оформить bus как внешний store и добавить метод:

- `getSnapshot(type)` или `getLast(type)`

Тогда минимальный контракт будет таким:

- `emit(type, payload)`
- `on(type, callback)`
- `getSnapshot(type)`

## Пример EventBus

```ts
type EventMap = {
  userChanged: { id: string; name: string };
  themeChanged: 'light' | 'dark';
};

type Unsubscribe = () => void;

class RxEventBus<Events extends Record<string, unknown>> {
  private subjects = new Map<keyof Events, ReplaySubject<any>>();
  private cache = new Map<keyof Events, unknown>();

  private ensureSubject<K extends keyof Events>(type: K): ReplaySubject<Events[K]> {
    let subject = this.subjects.get(type) as ReplaySubject<Events[K]> | undefined;

    if (!subject) {
      subject = new ReplaySubject<Events[K]>(1);
      this.subjects.set(type, subject);
    }

    return subject;
  }

  emit<K extends keyof Events>(type: K, payload: Events[K]) {
    this.cache.set(type, payload);
    this.ensureSubject(type).next(payload);
  }

  on<K extends keyof Events>(type: K, cb: (payload: Events[K]) => void): Unsubscribe {
    const sub = this.ensureSubject(type).subscribe(cb);
    return () => sub.unsubscribe();
  }

  getSnapshot<K extends keyof Events>(type: K): Events[K] | undefined {
    return this.cache.get(type) as Events[K] | undefined;
  }
}
```

## Hook для React

Важно, чтобы `subscribe` и `getSnapshot` были стабильны относительно `type`, иначе React будет лишний раз переподписываться.

```ts
import { useCallback, useSyncExternalStore } from 'react';

export function createUseBusValue<Events extends Record<string, unknown>>(
  bus: {
    on<K extends keyof Events>(type: K, cb: (payload: Events[K]) => void): () => void;
    getSnapshot<K extends keyof Events>(type: K): Events[K] | undefined;
  }
) {
  return function useBusValue<K extends keyof Events>(type: K): Events[K] | undefined {
    const subscribe = useCallback(
      (notify: () => void) => bus.on(type, () => notify()),
      [type]
    );

    const getSnapshot = useCallback(
      () => bus.getSnapshot(type),
      [type]
    );

    return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  };
}
```

## Использование

```ts
const bus = new RxEventBus<EventMap>();
export const useBusValue = createUseBusValue(bus);

function Profile() {
  const user = useBusValue('userChanged');

  if (!user) return null;

  return <div>{user.name}</div>;
}
```

## Почему лучше не читать snapshot из ReplaySubject напрямую

Технически можно пытаться получать последнее значение через кратковременную синхронную подписку на `ReplaySubject(1)`, но это плохой контракт для `useSyncExternalStore`.

Причины:

- React ожидает нормальный синхронный `getSnapshot`, а не обходную логику через подписку.
- Важно возвращать стабильно закэшированное значение.
- Такой код хуже читается и сложнее поддерживается.
- Явный cache делает bus предсказуемым внешним store.

## Практические рекомендации

- Хранить последнее значение каждого события в `Map`.
- Не вычислять snapshot через подписку на лету.
- Возвращать из `getSnapshot` тот же reference, если значение не менялось.
- Не мутировать payload после `emit`.
- Если нужно начальное значение до первого события, поддержать `initialValue` на уровне hook или bus.

## Короткий вывод

Если в bus уже используются `ReplaySubject(1)`, то он действительно уже близок к store. Для корректной интеграции с `useSyncExternalStore` лучше всего явно добавить синхронный `getSnapshot(type)` и строить React hook поверх пары `subscribe + getSnapshot`.
