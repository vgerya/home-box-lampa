import { useEffect, useRef, useState } from 'preact/hooks';
import type { Profile } from '../../core/types';
import { PROFILE_COLORS } from '../../core/merge';
import { Btn, Field, Modal, confirm } from '../components';
import { Icon } from '../icons';
import { router } from '../router';
import { core, dialog, toast, ui, useActive, useCore } from '../store';
import { cx } from '../util';

/** Coloured square with the first letter: the same on every device, needs no pictures. */
export function Avatar({ p, cls }: { p: Profile; cls?: string }) {
  const c = PROFILE_COLORS[p.color % PROFILE_COLORS.length];
  return <span class={cx('ava', cls)} style={{ background: c }} aria-hidden="true"><b>{(p.name.trim()[0] || '?').toUpperCase()}</b></span>;
}

const done = (start?: boolean) => { if (start || router.depth() < 2) router.root('home'); else router.back(); };

/** «Кто смотрит?»: one press picks a profile; «+» asks only for a name. */
export function Profiles({ start }: { start?: boolean }) {
  useCore('library');
  const active = useActive();
  const [edit, setEdit] = useState(false), [adding, setAdding] = useState(false);
  const list = core.profiles.list(), cur = core.profiles.current();
  const box = useRef<HTMLDivElement>(null);
  // the name box gets the cursor right away (on TV the remote's OK opens the keyboard)
  useEffect(() => {
    if (!adding || !box.current) return;
    const el = box.current.querySelector<HTMLElement>(ui.tv ? '[data-field]' : 'input');
    if (el) el.focus();
  }, [adding]);
  const pick = (p: Profile) => {
    if (edit) { editProfile(p); return; }
    const changed = p.id !== cur.id;
    core.profiles.use(p.id);
    if (changed && !start) toast('Смотрит ' + p.name);
    done(start);
  };
  const add = (name: string) => {
    setAdding(false);
    if (!name.trim()) return;
    const p = core.profiles.add(name);
    if (!edit) { core.profiles.use(p.id); toast('Создан профиль ' + p.name); done(start); }
  };
  return (
    <main class="screen profiles" data-screen={active ? 'active' : 'bg'} hidden={!active} data-scroll="y">
      <div class="pf-in">
        <h1>{edit ? 'Профили' : 'Кто смотрит?'}</h1>
        <div class="pf-row" data-group>
          {list.map((p) => (
            <button type="button" key={p.id} class={cx('pf', p.id === cur.id && 'cur')} data-f data-k={'pf' + p.id} data-af={p.id === cur.id && !adding ? '' : undefined}
              aria-label={edit ? 'Изменить профиль ' + p.name : p.name} onClick={() => pick(p)}>
              <Avatar p={p} />{edit && <span class="pf-ed"><Icon n="edit" /></span>}<span class="pf-n">{p.name}</span>
            </button>
          ))}
          {list.length < 8 && (adding
            ? <div class="pf pf-new"><span class="ava ava-add"><Icon n="plus" /></span><div class="pf-f" ref={box}><Field bare af label="Имя профиля" placeholder="Имя" value="" k="pfname" onCommit={add} /></div></div>
            : <button type="button" class="pf pf-add" data-f data-k="pfadd" onClick={() => setAdding(true)} aria-label="Добавить профиль"><span class="ava ava-add"><Icon n="plus" /></span><span class="pf-n">Добавить</span></button>)}
        </div>
        <div class="acts pf-acts">
          {edit ? <Btn kind="primary" k="pfdone" onClick={() => setEdit(false)}>Готово</Btn>
            : <Btn icon="edit" k="pfedit" onClick={() => setEdit(true)}>Изменить профили</Btn>}
        </div>
        {!edit && <p class="pf-hint">У каждого профиля своё избранное, «Позже» и история. Настройки и серверы общие.</p>}
      </div>
    </main>
  );
}

function editProfile(p: Profile) {
  dialog((close) => <EditProfile p={p} close={close} />);
}
function EditProfile({ p, close }: { p: Profile; close: () => void }) {
  const [name, setName] = useState(p.name), [color, setColor] = useState(p.color);
  const save = (n = name, c = color) => core.profiles.update(p.id, { name: n, color: c });
  return (
    <Modal onClose={close} label="Профиль" cls="pf-modal">
      <div class="pf-mh"><Avatar p={{ ...p, name, color }} /><h2>{name || 'Профиль'}</h2></div>
      <Field label="Имя" value={name} k="pfrename" onCommit={(v) => { if (v.trim()) { setName(v.trim()); save(v.trim()); } }} />
      <div class="pf-colors" role="radiogroup" aria-label="Цвет" data-group>
        {PROFILE_COLORS.map((c, i) => <button type="button" key={c} role="radio" aria-checked={i === color} aria-label={'Цвет ' + (i + 1)} data-f data-k={'pfc' + i} class={cx('pf-c', i === color && 'on')} style={{ background: c }} onClick={() => { setColor(i); save(name, i); }}>{i === color && <Icon n="check" />}</button>)}
      </div>
      <div class="acts">
        <Btn kind="primary" af onClick={close}>Готово</Btn>
        {!p.main && <Btn icon="trash" onClick={() => confirm('Удалить профиль «' + p.name + '»?', 'Избранное, «Позже» и история этого профиля удалятся на всех устройствах.', [{ label: 'Удалить', kind: 'danger', run: () => { core.profiles.remove(p.id); close(); } }])}>Удалить</Btn>}
      </div>
    </Modal>
  );
}

/** Small avatar for the side rail and the phone top bar: opens «Кто смотрит?». */
export function ProfileButton({ rail }: { rail?: boolean }) {
  useCore('library');
  const p = core.profiles.current();
  return (
    <button type="button" class={cx(rail ? 'nav-i nav-pf' : 'btn btn-plain btn-i top-pf')} data-f data-k="navpf" aria-label={'Профиль: ' + p.name + '. Сменить'} title={rail ? undefined : p.name}
      onClick={() => router.push({ name: 'profiles' })}><Avatar p={p} cls="ava-s" />{rail && <span>{p.name}</span>}</button>
  );
}
