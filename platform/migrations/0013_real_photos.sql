-- Migga's two scooters (from Migga/README.md) with their photos.
UPDATE vehicles SET name = 'Honda Dio · Yellow & Black', plate = 'BIK-1850',
  description = 'Automatic 110cc scooter. 2 free helmets. Third-party insurance.', photo = '/img/scooters/bik-1850-yellow.webp'
WHERE id = 1;
UPDATE vehicles SET name = 'Honda Dio · Red & White', plate = 'BEB-1495',
  description = 'Automatic 110cc scooter. 2 free helmets. Third-party insurance.', photo = '/img/scooters/beb-1495-red.webp'
WHERE id = 2;

-- Fresco Flavours: real photos of the restaurant and food.
UPDATE places SET gallery =
  '/img/fresco/fresco-7988.webp | Fresco Flavours Sigiriya, Hotel Road' || char(10) ||
  '/img/fresco/fresco-7523.webp | Rice, chicken and fresh salad' || char(10) ||
  '/img/fresco/fresco-7564.webp | Evening in the garden' || char(10) ||
  '/img/fresco/fresco-7751.webp | House special' || char(10) ||
  '/img/fresco/fresco-7521.webp | Rice plate with salad' || char(10) ||
  '/img/fresco/fresco-8523.webp | A busy dinner' || char(10) ||
  '/img/fresco/fresco-7750.webp | With a fried egg on top' || char(10) ||
  '/img/fresco/fresco-7749.webp | Fresh from the kitchen' || char(10) ||
  '/img/fresco/fresco-7550.webp | Lunch plate' || char(10) ||
  '/img/fresco/fresco-7531.webp | Guests at lunch'
WHERE slug = 'fresco-flavours-sigiriya' AND gallery = '';
