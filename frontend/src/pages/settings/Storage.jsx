import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Minus, Plus } from 'lucide-react';
import { CardSkeleton, ConfirmDialog, ErrorState, MetricBar } from '@/components/app';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatBytesGb } from '@/pages/apps/model';
import { getStorage, setStoragePacks } from './billing-api';
import { useCall, useDo } from './api';
import { money } from './Plan';

const date = (value) => new Date(value).toLocaleDateString();
const packsText = (n) => `${n} extra pack${n === 1 ? '' : 's'}`;

function Row({ label, children }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium tabular-nums">{children}</dd>
    </div>
  );
}

function ThisMonth({ data }) {
  const s = data.bySignal ?? {};
  return (
    <Card className="surface card-accent">
      <CardHeader>
        <CardTitle className="font-serif text-base">Storage used this month</CardTitle>
        <CardDescription>
          Logs (including container logs) and traces. The count starts again on{' '}
          {date(data.resetsAt)}.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <MetricBar
          label="Used"
          value={data.percent}
          detail={`${formatBytesGb(data.usedBytes)} of ${formatBytesGb(data.limitBytes)}`}
        />
        <dl className="space-y-1.5 text-sm">
          <Row label="Logs">{formatBytesGb(s.logs)}</Row>
          <Row label="Traces">{formatBytesGb(s.traces)}</Row>
          {s.metrics > 0 && (
            <Row label="App metrics (counted, not stored yet)">{formatBytesGb(s.metrics)}</Row>
          )}
        </dl>
        <p className="text-sm text-muted-foreground">
          At 100% new data is refused until the month ends or you get more storage.
        </p>
      </CardContent>
    </Card>
  );
}

function Estimate({ data }) {
  const over = data.usedBytes >= data.limitBytes;
  return (
    <Card className="surface card-accent">
      <CardHeader>
        <CardTitle className="font-serif text-base">Estimate</CardTitle>
        <CardDescription>Based on your average per day so far this month.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="space-y-1.5 text-sm">
          <Row label="Average per day">{formatBytesGb(data.dailyAverageBytes)}</Row>
          <Row label="Expected by the end of the month">
            {formatBytesGb(data.projectedBytes)} ({Math.round(data.projectedPercent)}% of your limit)
          </Row>
        </dl>
        {data.runsOutAt ? (
          <Alert variant="destructive" role="status">
            <AlertTitle>
              {over ? 'Your storage is used up' : `You may run out on ${date(data.runsOutAt)}`}
            </AlertTitle>
            <AlertDescription>
              {over
                ? 'New data is being refused.'
                : 'At this rate your storage will be full before the month ends.'}
            </AlertDescription>
          </Alert>
        ) : (
          <p className="text-sm">You are on track to stay within your limit this month.</p>
        )}
      </CardContent>
    </Card>
  );
}

function Limit({ data }) {
  const [packs, setPacks] = useState(data.packs);
  useEffect(() => setPacks(data.packs), [data.packs]);
  const save = useDo(setStoragePacks, { success: 'Storage updated.' });
  const [confirming, setConfirming] = useState(false);
  const { pack, plan, canManage, canBuy } = data;
  const most = canBuy ? data.maxPacks : data.packs; // without online payment, packs can only be removed
  const extra = data.suggestedPacks - data.packs;
  const removing = packs < data.packs;
  const newLimit = data.includedBytes + packs * pack.gb * 1024 ** 3;
  const apply = () => save.mutate(packs, { onSuccess: () => setConfirming(false) });
  const price = (n) => `${money(n * pack.inrPaise, 'INR')} (${money(n * pack.usdCents, 'USD')})`;

  return (
    <Card className="surface card-accent">
      <CardHeader>
        <CardTitle className="font-serif text-base">Your storage limit</CardTitle>
        <CardDescription>
          Extra storage comes in packs of {pack.gb} GB, {price(1)} per pack per month.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="space-y-1.5 text-sm">
          <Row label={`Included in the ${plan.name} plan`}>{formatBytesGb(data.includedBytes)}</Row>
          <Row label={packsText(data.packs)}>{formatBytesGb(data.packs * pack.gb * 1024 ** 3)}</Row>
          <Row label="Total per month">{formatBytesGb(data.limitBytes)}</Row>
        </dl>
        {!plan.paid ? (
          <p className="text-sm">
            Extra storage is available on paid plans.{' '}
            <Link to="/settings/plan" className="underline underline-offset-4">
              See plans
            </Link>
          </p>
        ) : !canManage ? (
          <p className="text-sm text-muted-foreground">Only the owner can change extra storage.</p>
        ) : (
          <div className="space-y-3 border-t pt-4">
            {extra > 0 && (
              <p className="text-sm">
                To cover this month&apos;s expected use, we suggest{' '}
                <strong>{packsText(data.suggestedPacks)}</strong>.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <div role="group" aria-label="Extra storage packs" className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Remove one pack"
                  disabled={packs <= 0}
                  onClick={() => setPacks(packs - 1)}
                >
                  <Minus className="size-4" aria-hidden="true" />
                </Button>
                <span className="min-w-8 text-center font-semibold tabular-nums" aria-live="polite">
                  {packs}
                </span>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Add one pack"
                  disabled={packs >= most}
                  onClick={() => setPacks(packs + 1)}
                >
                  <Plus className="size-4" aria-hidden="true" />
                </Button>
              </div>
              <Button
                disabled={packs === data.packs || save.isPending}
                onClick={() => (removing ? setConfirming(true) : apply())}
              >
                {save.isPending ? 'Saving…' : 'Save'}
              </Button>
              <span className="text-sm text-muted-foreground">
                {packs === 0 ? 'No extra cost' : `+${packs * pack.gb} GB for ${price(packs)} per month`}
              </span>
            </div>
            {!canBuy && (
              <p className="text-sm text-muted-foreground">
                Extra storage can&apos;t be bought online yet. Contact support to add it.
              </p>
            )}
          </div>
        )}
      </CardContent>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Remove extra storage?"
        description={`Your limit becomes ${formatBytesGb(newLimit)} per month.${
          data.usedBytes >= newLimit
            ? ' You have already used more than that, so new data is refused at once.'
            : ''
        }${canBuy ? '' : ' To get the storage back you will need to contact support.'}`}
        confirmLabel="Remove storage"
        destructive
        loading={save.isPending}
        onConfirm={apply}
      />
    </Card>
  );
}

export default function Storage() {
  const query = useCall(['storage'], getStorage);
  if (query.isPending) return <CardSkeleton />;
  if (query.isError)
    return (
      <ErrorState
        title="We couldn't load storage"
        error={query.error}
        onRetry={() => query.refetch()}
      />
    );
  return (
    <div className="space-y-6">
      <ThisMonth data={query.data} />
      <Estimate data={query.data} />
      <Limit data={query.data} />
    </div>
  );
}
