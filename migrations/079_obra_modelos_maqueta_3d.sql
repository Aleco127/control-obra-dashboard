-- 079 · Maqueta 3D de la obra en el portal del cliente (4-dic-2026)
-- Un archivo .mq3d por obra (bucket privado 'documentos', ruta empresa/<id>/modelos/<obra>/...): geometría del modelo
-- de Revit agrupada por concepto del presupuesto, ligada a las actividades del programa (ids de actividades_programa).
-- El archivo nunca trae precios. El portal lo pide a la función de borde portal-archivo ({modelo:true, obra_id}).
--   estado 'borrador'  -> sólo se entrega con la clave de vista previa (?previa=<clave_previa> en el portal)
--   estado 'publicado' -> portal_payload lo anuncia en 'modelo' y el cliente ve la sección «Maqueta 3D»

create table if not exists control_obra.obra_modelos (
  id            bigserial primary key,
  obra_id       integer not null references control_obra.obras(id) on delete cascade,
  empresa_id    integer not null,
  nombre        text not null default 'Maqueta 3D',
  archivo_path  text not null,
  tamano_bytes  integer,
  estado        text not null default 'borrador' check (estado in ('borrador', 'publicado')),
  clave_previa  text not null default encode(gen_random_bytes(12), 'hex'),
  resumen       jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint obra_modelos_obra_uq unique (obra_id)
);
comment on table control_obra.obra_modelos is 'Maqueta 3D por obra para el portal del cliente (archivo .mq3d en el bucket documentos). Sin políticas: sólo la leen portal_payload (publicado) y la función de borde portal-archivo.';

alter table control_obra.obra_modelos enable row level security;
revoke all on control_obra.obra_modelos from anon, authenticated;
revoke all on sequence control_obra.obra_modelos_id_seq from anon, authenticated;

-- portal_payload anuncia la maqueta publicada (misma firma; se inserta la llave 'modelo' antes de 'novedades')
do $mig$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'control_obra' and p.proname = 'portal_payload';
  if v_def is null then raise exception 'portal_payload no existe'; end if;
  if position('''modelo''' in v_def) = 0 then
    if position('''novedades'', jsonb_build_object(' in v_def) = 0 then raise exception 'portal_payload cambió: no se encontró la llave novedades'; end if;
    v_def := replace(v_def, '''novedades'', jsonb_build_object(',
      '''modelo'', (select jsonb_build_object(''id'', mo.id, ''nombre'', mo.nombre, ''actualizado'', mo.updated_at) from control_obra.obra_modelos mo where mo.obra_id = v_o.id and mo.estado = ''publicado''),' || E'\n    ' ||
      '''novedades'', jsonb_build_object(');
    execute v_def;
  end if;
end $mig$;

grant select, insert, update, delete on control_obra.obra_modelos to service_role;
grant usage on sequence control_obra.obra_modelos_id_seq to service_role;
