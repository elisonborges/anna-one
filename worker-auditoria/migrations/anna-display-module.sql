INSERT INTO public.modules (code,name,status) SELECT 'anna-display','AnnA Display','available' WHERE NOT EXISTS (SELECT 1 FROM public.modules WHERE code='anna-display');
