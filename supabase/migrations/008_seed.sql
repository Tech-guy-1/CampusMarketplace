-- The marketplace categories. Safe to run again.
insert into categories (name, slug, icon, tone, position) values
  ('Textbooks', 'textbooks', 'book-open', 1, 0),
  ('Electronics', 'electronics', 'laptop', 2, 1),
  ('Furniture', 'furniture', 'armchair', 3, 2),
  ('Clothing', 'clothing', 'shirt', 4, 3),
  ('Bikes and transport', 'bikes-and-transport', 'bike', 5, 4),
  ('Food and drink', 'food-and-drink', 'utensils', 6, 5),
  ('Tickets and events', 'tickets-and-events', 'ticket', 1, 6),
  ('Services', 'services', 'wrench', 2, 7)
on conflict (name) do update set icon = excluded.icon, tone = excluded.tone, position = excluded.position;
