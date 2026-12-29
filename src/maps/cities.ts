export type CityId = 'moscow' | 'petersburg' | 'vladivostok';
export interface Station {
  name: string;
  kind: string;
  lon: number;
  lat: number;
  traits: string;
}
export interface City {
  name: string;
  stations: Station[];
}
export const CITIES: Record<CityId, City> = {
  moscow: {
    name: 'Москва',
    stations: [
      { name: 'Киевский вокзал', kind: 'kiev', lon: 37.5672, lat: 55.7431, traits: 'Светлый фасад и высокая часовая башня.' },
      { name: 'Казанский вокзал', kind: 'kazan', lon: 37.6556, lat: 55.7736, traits: 'Асимметричные корпуса и ярусная башня.' },
      { name: 'Ярославский вокзал', kind: 'yaroslav', lon: 37.6573, lat: 55.7764, traits: 'Массивный шатёр и большая входная арка.' },
    ],
  },
  petersburg: {
    name: 'Санкт-Петербург',
    stations: [
      { name: 'Московский вокзал', kind: 'moskov', lon: 30.3622, lat: 59.9297, traits: 'Охристый фасад и центральная башня с часами.' },
      { name: 'Витебский вокзал', kind: 'vitebsk', lon: 30.3289, lat: 59.9199, traits: 'Часовая башня и купол в стиле модерн.' },
      { name: 'Финляндский вокзал', kind: 'finland', lon: 30.3566, lat: 59.9557, traits: 'Горизонтальный корпус, часы и высокий шпиль.' },
    ],
  },
  vladivostok: {
    name: 'Владивосток',
    stations: [
      { name: 'Владивосток', kind: 'vlad', lon: 131.8814, lat: 43.1111, traits: 'Неорусский фасад, шатры и арочные входы.' },
      { name: 'Вторая Речка', kind: 'second', lon: 131.9045, lat: 43.1641, traits: 'Станционный павильон у прибрежной линии.' },
      { name: 'Угольная', kind: 'ugol', lon: 132.0603, lat: 43.3042, traits: 'Северный железнодорожный узел, район Трудового.' },
    ],
  },
};
export interface MapSelection { city: CityId; station: number }
export const DEFAULT_SELECTION: MapSelection = { city: 'moscow', station: 0 };

