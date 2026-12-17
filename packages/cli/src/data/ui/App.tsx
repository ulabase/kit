import { useEffect, useState } from 'react';
import { planLabel } from '../../services.js';
import type { AuthConfig } from '@ulabase/kit';
import { connect, listServices, pick } from '../services.js';
import type { Access, Service } from '../services.js';
import { Collections } from './Collections.js';
import { CURSOR_WIDTH, List } from './List.js';
import type { Column } from './List.js';
import { Empty, Panel, Screen, useArea } from './Screen.js';
import { useTask } from './task.js';

/** How a service is called on the screens: its name, or its id when it has none. */
const nameOf = (service: Service) => service.name || service._id;

/** The columns of the services. The name takes the room the others leave. */
function columnsFor(services: Service[], width: number): Column<Service>[] {
  const fixed: Column<Service>[] = [
    { title: 'Plan', width: 10, value: s => planLabel(s.plan) },
    { title: 'Region', width: 14, value: s => s.region ?? '' },
  ];
  // the team says something only when there are more
  if (new Set(services.map(s => s.org._id)).size > 1) {
    fixed.push({ title: 'Team', width: 16, value: s => s.org.name ?? '' });
  }
  const id: Column<Service> = { title: 'Id', width: 8, value: s => s._id };
  const taken = [id, ...fixed].reduce((sum, c) => sum + c.width + 2, 0);
  return [id, { title: 'Name', width: Math.max(10, width - taken), value: s => s.name ?? '' }, ...fixed];
}

/** The services of the user, and the one that is open. */
export function App({ tokens, srvId }: { tokens: Access[]; srvId?: string }) {
  const { busy, message, setMessage, run } = useTask();
  const { width, height } = useArea();
  // null until Ulabase has answered
  const [found, setFound] = useState<Service[] | null>(null);
  const services = found ?? [];
  const [cursor, setCursor] = useState(0);
  const [open, setOpen] = useState<{ service: Service; config: AuthConfig } | null>(null);

  const load = (wanted?: string) =>
    run(async () => {
      const { services: now, refused } = await listServices(tokens);
      setFound(now);
      if (wanted) {
        const service = pick(now, wanted);
        setCursor(now.indexOf(service));
        setOpen({ service, config: await connect(service) });
      }
      if (refused === 0) return null;
      return { text: `${refused} of your ${tokens.length} tokens no longer work${refused === 1 ? 's' : ''}`, error: true };
    });
  useEffect(() => void load(srvId), []);

  if (open) return <Collections config={open.config} service={nameOf(open.service)} onBack={() => setOpen(null)} />;

  const current = services[Math.min(cursor, services.length - 1)];
  return (
    <Screen
      path={['services']}
      actions={[
        {
          key: 'Enter',
          label: 'open',
          run: () => {
            setMessage(null);
            if (current) void run(async () => setOpen({ service: current, config: await connect(current) }));
          },
        },
        { key: 'r', label: 'refresh', run: () => void load(), minor: true },
      ]}
      message={message}
      busy={busy}
    >
      <Panel title="Your services" info={services.length > 0 ? String(services.length) : ''} width={width} height={height}>
        {found?.length === 0 ? (
          <Empty>You have no service yet. Create one at https://ulabase.com, then press r.</Empty>
        ) : (
          <List
            rows={services}
            rowId={s => s._id}
            columns={columnsFor(services, width - 4 - CURSOR_WIDTH)}
            height={height - 2}
            cursor={cursor}
            onCursor={setCursor}
            active={!busy}
          />
        )}
      </Panel>
    </Screen>
  );
}
