ALTER TABLE "households" ALTER COLUMN "currency" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "households" ALTER COLUMN "currency" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "households" ADD COLUMN "timezone" text;--> statement-breakpoint
UPDATE "households" SET "timezone" = 'Asia/Tbilisi';--> statement-breakpoint

-- Every household created before personal mode existed is a group.
ALTER TABLE "households" ADD COLUMN "kind" text;--> statement-breakpoint
UPDATE "households" SET "kind" = 'group';--> statement-breakpoint
ALTER TABLE "households" ALTER COLUMN "kind" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "households" ADD CONSTRAINT "households_kind_check" CHECK ("households"."kind" in ('group', 'personal'));--> statement-breakpoint

ALTER TABLE "expenses" ADD COLUMN "currency" text;--> statement-breakpoint
UPDATE "expenses" e SET "currency" = coalesce(h."currency", 'GEL')
FROM "households" h WHERE h."id" = e."household_id";--> statement-breakpoint
ALTER TABLE "expenses" ALTER COLUMN "currency" SET NOT NULL;--> statement-breakpoint

-- Give existing ledgers the expanded default categories: add the missing ones and merge new
-- synonyms into the defaults they already have, keeping any aliases people added themselves.
CREATE TEMP TABLE default_categories (name text, emoji text, aliases text[], position integer);--> statement-breakpoint
INSERT INTO default_categories VALUES
  ('Продукты', '🛒', ARRAY['продукты', 'продукт', 'еда', 'магазин', 'магаз', 'супермаркет', 'гипермаркет', 'рынок', 'базар', 'овощи', 'фрукты', 'мясо', 'хлеб', 'молоко', 'бакалея', 'карфур', 'спар', 'никора', 'гудвил', 'агрохаб', 'фреска', 'пятерочка', 'магнит', 'перекресток', 'ашан', 'вкусвилл', 'лента', 'дикси', 'grocery', 'groceries', 'food', 'carrefour', 'spar', 'nikora', 'goodwill', 'agrohub']::text[], 0),
  ('Кафе/рестораны', '🍽', ARRAY['кафе', 'кафешка', 'ресторан', 'рестик', 'кофе', 'кофейня', 'бар', 'паб', 'доставка', 'волт', 'глово', 'обед', 'ужин', 'завтрак', 'ланч', 'бранч', 'фастфуд', 'шаурма', 'шаверма', 'пицца', 'суши', 'роллы', 'бургер', 'макдак', 'кфс', 'хинкали', 'хачапури', 'кальян', 'перекус', 'столовая', 'wolt', 'glovo', 'cafe', 'coffee', 'restaurant', 'lunch', 'dinner', 'breakfast', 'bar', 'kfc']::text[], 1),
  ('Транспорт', '🚕', ARRAY['транспорт', 'такси', 'болт', 'убер', 'метро', 'автобус', 'маршрутка', 'трамвай', 'троллейбус', 'электричка', 'поезд', 'проезд', 'бензин', 'топливо', 'заправка', 'парковка', 'каршеринг', 'самокат', 'автомойка', 'мойка', 'шиномонтаж', 'автосервис', 'taxi', 'bolt', 'uber', 'metro', 'bus', 'fuel', 'parking']::text[], 2),
  ('Жильё/коммуналка', '🔑', ARRAY['жилье', 'аренда', 'квартира', 'квартплата', 'коммуналка', 'коммунальные', 'свет', 'электричество', 'газ', 'отопление', 'водоканал', 'залог', 'rent', 'utilities']::text[], 3),
  ('Связь/интернет', '📱', ARRAY['связь', 'интернет', 'инет', 'телефон', 'мобильный', 'мобильная', 'мобила', 'симка', 'роуминг', 'магти', 'силкнет', 'билайн', 'мтс', 'мегафон', 'internet', 'phone', 'magti', 'silknet']::text[], 4),
  ('Дом/быт', '🏠', ARRAY['дом', 'быт', 'хозтовары', 'хозяйственное', 'химия', 'бытовая', 'ремонт', 'мебель', 'посуда', 'икеа', 'уборка', 'клининг', 'инструменты', 'стройматериалы', 'леруа', 'текстиль', 'ikea', 'home', 'household']::text[], 5),
  ('Здоровье', '💊', ARRAY['здоровье', 'аптека', 'лекарства', 'лекарство', 'таблетки', 'витамины', 'врач', 'доктор', 'клиника', 'больница', 'стоматолог', 'зубной', 'анализы', 'медицина', 'медцентр', 'псп', 'аверси', 'pharmacy', 'doctor', 'psp', 'aversi']::text[], 6),
  ('Красота/уход', '💅', ARRAY['красота', 'уход', 'парикмахер', 'парикмахерская', 'стрижка', 'барбер', 'барбершоп', 'маникюр', 'педикюр', 'ногти', 'косметика', 'косметолог', 'салон', 'массаж', 'beauty', 'barber']::text[], 7),
  ('Одежда', '👕', ARRAY['одежда', 'обувь', 'шмотки', 'кроссовки', 'куртка', 'джинсы', 'футболка', 'носки', 'белье', 'платье', 'clothes', 'shoes', 'zara']::text[], 8),
  ('Развлечения', '🎬', ARRAY['развлечения', 'кино', 'кинотеатр', 'досуг', 'концерт', 'театр', 'музей', 'выставка', 'клуб', 'вечеринка', 'тусовка', 'боулинг', 'квест', 'игры', 'игра', 'караоке', 'фестиваль', 'cinema', 'movie', 'concert', 'party', 'games']::text[], 9),
  ('Подписки', '🔁', ARRAY['подписка', 'подписки', 'нетфликс', 'спотифай', 'ютуб', 'айклауд', 'кинопоиск', 'впн', 'netflix', 'spotify', 'youtube', 'icloud', 'chatgpt', 'vpn', 'subscription']::text[], 10),
  ('Путешествия', '✈️', ARRAY['путешествия', 'путешествие', 'поездка', 'отпуск', 'отель', 'гостиница', 'хостел', 'эйрбнб', 'букинг', 'авиабилеты', 'самолет', 'перелет', 'виза', 'экскурсия', 'travel', 'hotel', 'airbnb', 'booking', 'flight']::text[], 11),
  ('Подарки', '🎁', ARRAY['подарки', 'подарок', 'цветы', 'букет', 'сувениры', 'сувенир', 'gift', 'flowers']::text[], 12),
  ('Спорт', '🏋️', ARRAY['спорт', 'спортзал', 'зал', 'фитнес', 'тренировка', 'тренер', 'бассейн', 'йога', 'gym', 'sport', 'fitness']::text[], 13),
  ('Животные', '🐾', ARRAY['животные', 'питомец', 'кошка', 'котик', 'собака', 'корм', 'ветеринар', 'ветклиника', 'зоомагазин', 'наполнитель', 'груминг', 'pets', 'vet']::text[], 14),
  ('Дети', '🧸', ARRAY['дети', 'ребенок', 'детск', 'игрушки', 'игрушка', 'садик', 'детсад', 'школа', 'няня', 'подгузники', 'памперсы', 'кружок', 'kids']::text[], 15),
  ('Образование', '📚', ARRAY['образование', 'учеба', 'курсы', 'курс', 'обучение', 'книги', 'книга', 'репетитор', 'университет', 'уроки', 'education', 'books', 'course']::text[], 16),
  ('Техника', '💻', ARRAY['техника', 'электроника', 'гаджеты', 'гаджет', 'ноутбук', 'наушники', 'компьютер', 'зарядка', 'смартфон', 'electronics', 'laptop']::text[], 17),
  ('Прочее', '📦', ARRAY['прочее', 'другое', 'разное', 'other', 'misc']::text[], 18);--> statement-breakpoint
UPDATE "categories" c
SET "aliases" = ARRAY(SELECT DISTINCT unnest(c."aliases" || d."aliases")),
  "position" = d."position"
FROM default_categories d
WHERE lower(c."name") = lower(d."name");--> statement-breakpoint
INSERT INTO "categories" ("household_id", "name", "emoji", "aliases", "position")
SELECT h."id", d."name", d."emoji", d."aliases", d."position"
FROM "households" h CROSS JOIN default_categories d
ON CONFLICT DO NOTHING;--> statement-breakpoint
DROP TABLE default_categories;
