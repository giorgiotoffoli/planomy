alter table public.notes
  add column accent text check (accent in ('sage', 'clay', 'slate', 'lilac', 'sand')),
  add column sort_position double precision
    check (sort_position > '-Infinity'::double precision and sort_position < 'Infinity'::double precision);

alter table public.note_folders
  add column accent text check (accent in ('sage', 'clay', 'slate', 'lilac', 'sand')),
  add column sort_position double precision
    check (sort_position > '-Infinity'::double precision and sort_position < 'Infinity'::double precision);
