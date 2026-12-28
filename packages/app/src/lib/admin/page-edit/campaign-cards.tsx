import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { Button } from '@better-giving/operator/components/controls/Button';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { ChoiceChips } from '@better-giving/operator/components/forms/ChoiceChips';
import { DateField } from '@better-giving/operator/components/forms/DateField';
import { Field } from '@better-giving/operator/components/forms/Field';
import { FieldMessage } from '@better-giving/operator/components/forms/FieldMessage';
import { type Resized, resizeImage } from '@better-giving/operator/images/resize';
import { type DragEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { getFormProps } from '@conform-to/react';
import { useFetcher, useSubmit } from 'react-router';
import { BENEFIT_LIMITS } from '../forms/benefit-fields';
import { benefitLock } from '../forms/benefit-lock';
import { FormWaysToGive } from '../forms/form-ways-to-give';
import { Counter, DonationBox, ShareMessage } from './page-fields';
import { type AdminActionData, resultFor, useAdminForm } from '../use-admin-form';
import { readAmount } from '$lib/forms/amounts';
import { defineForm } from '$lib/forms/definition';
import { choiceOnForm, leavesNoGift } from '$lib/forms/giving-choice';
import type { FormGiving } from '$lib/forms/giving-choice-input';
import {
	AMOUNT_LABEL_MAX,
	CAMPAIGN_AMOUNTS_MAX,
	CAMPAIGN_GENERAL_INPUT,
	CAMPAIGN_END_INPUT,
	type CampaignEndSeed,
	CAMPAIGN_BENEFIT_INPUT,
	type CampaignBenefitSeed,
	CAMPAIGN_GIVING_INPUT,
	type CampaignGivingSeed,
	CAMPAIGN_GOAL_INPUT,
	CAMPAIGN_MEDIA_INPUT,
	CAMPAIGN_SETTINGS_INPUT,
	type CampaignGeneralSeed,
	type CampaignGoalSeed,
	type CampaignMediaSeed,
	type CampaignSettingsSeed,
	EDIT_BOXES,
	EDIT_FORMS,
	type GoalMode,
	type PlacedPhoto,
	STORY_MAX
} from '$lib/page/edit-forms';
import { imageSrc } from '$lib/page/image-src';
import { plainText, type RichTextDocument } from '$lib/rich-text/document';
import { RichTextEditor } from '../rich-text/rich-text-editor';
import { AffixedField } from './affixed-field';
import { amountsChanged, programChanged, storyKey, textsChanged, ticksChanged } from './changed';
import { MoneyField } from './money-field';
import { postPhoto, type UploadAnswer } from './photo-upload';
import { ReplacePhotoControl, replaceRefusal } from './replace-photo';
import {
	editableCard,
	SectionCard,
	usePhotoRefusal,
	useScreenAnswer,
	useSeeded
} from './section-card';

// a tab holds several cards. each card posts only the fields it owns.
// the cards whose boxes a script writes — the description, the photos, the amount rows — hold what
// is typed in state seeded from the loader (`useSeeded`), and say whether they hold a change by
// comparing that state with the seed as the save stores it (./changed.ts). Settings' boxes are
// plain, and conform's own reading of them is compared the same way, but for its ways to give, which
// report a change themselves (`onChanged` in ../forms/form-ways-to-give.tsx).

const GIVING = defineForm({ id: EDIT_FORMS.campaignGiving, schema: CAMPAIGN_GIVING_INPUT });
const BENEFIT = defineForm({ id: EDIT_FORMS.campaignBenefit, schema: CAMPAIGN_BENEFIT_INPUT });
const END = defineForm({ id: EDIT_FORMS.campaignEnd, schema: CAMPAIGN_END_INPUT });
const GENERAL = defineForm({ id: EDIT_FORMS.campaignGeneral, schema: CAMPAIGN_GENERAL_INPUT });
const MEDIA = defineForm({ id: EDIT_FORMS.campaignMedia, schema: CAMPAIGN_MEDIA_INPUT });
const GOAL = defineForm({ id: EDIT_FORMS.campaignGoal, schema: CAMPAIGN_GOAL_INPUT });
const SETTINGS = defineForm({ id: EDIT_FORMS.campaignSettings, schema: CAMPAIGN_SETTINGS_INPUT });

/** the question General's save came back with instead of a write. */
type Question =
	| { readonly kind: 'move'; readonly from: string; readonly to: string }
	| { readonly kind: 'takeover'; readonly holder: string; readonly to: string };

function questionIn(answer: AdminActionData): Question | null {
	const ask = answer?.ask;
	if (typeof ask !== 'object' || ask === null || !('kind' in ask)) return null;
	return ask as Question;
}

/** the first message under `name` in a form's errors. */
function firstError(errors: Record<string, string[] | undefined> | undefined, name: string) {
	const said = errors?.[name]?.[0];
	return said === undefined ? undefined : said;
}

type CardProps<Seed> = { readonly seed: Seed; readonly version: number };

/**
 * General: the name, the campaign link. a link that would stop a published
 * campaign's address working, or take an ended campaign's, comes back as a question; yes posts the
 * card again with that question answered.
 */
export const GeneralCard = editableCard(GeneralCardFields);

function GeneralCardFields({
	seed,
	version,
	wasPublished,
	host
}: CardProps<CampaignGeneralSeed> & {
	/** the site address the link is affixed to — `example.org/`. */
	readonly host: string;
	readonly wasPublished: boolean;
}) {
	const answer = useScreenAnswer();
	const [form, fields] = useAdminForm(GENERAL, answer, { defaultValue: { ...seed.boxes } });
	const [name, setName] = useSeeded(seed.boxes.name, () => seed.boxes.name);
	const [slug, setSlug] = useSeeded(seed.boxes.slug, () => seed.boxes.slug);
	const [question, setQuestion] = useState<Question | null>(null);
	const [answered, setAnswered] = useState(answer);
	if (answered !== answer) {
		setAnswered(answer);
		setQuestion(questionIn(answer));
	}
	const submit = useSubmit();

	const changed = name.trim() !== seed.boxes.name || slug.trim().toLowerCase() !== seed.boxes.slug;

	/** the card posted again with `kind` answered yes. */
	const yes = (kind: Question['kind']) => {
		const element = document.forms.namedItem(GENERAL.id);
		if (element === null) return;
		const body = new FormData(element);
		body.set(kind, 'on');
		if (kind === 'takeover' && question?.kind === 'takeover') body.set(EDIT_BOXES.move, 'on');
		setQuestion(null);
		submit(body, { method: 'post' });
	};
	const no = () => setQuestion(null);

	return (
		<SectionCard
			form={getFormProps(form)}
			title="General"
			titleHidden
			version={version}
			changed={changed}
		>
			<Field
				id={fields.name.id}
				name={fields.name.name}
				label="Name"
				value={name}
				onChange={(event) => setName(event.currentTarget.value)}
				error={firstError(form.allErrors, fields.name.name)}
			/>
			<AffixedField
				id={fields.slug.id}
				name={fields.slug.name}
				label="Campaign link"
				hint={
					wasPublished ? 'Change this and links you’ve already shared stop working.' : undefined
				}
				affix={host}
				affixAt="start"
				value={slug}
				onValueChange={setSlug}
				error={firstError(form.allErrors, fields.slug.name)}
			/>
			{question?.kind === 'move' ? (
				<Modal
					title={`Change the link to ${question.to}?`}
					danger="Change link"
					dangerProps={{ type: 'button', onClick: () => yes('move') }}
					cancel="Cancel"
					cancelProps={{ type: 'button', onClick: no }}
					onDismiss={no}
				>
					<p>
						<code className="adm-chip">{question.from}</code> stops working, and links already
						shared to it will find nothing.
					</p>
				</Modal>
			) : null}
			{question?.kind === 'takeover' ? (
				<Modal
					title={`Use ${question.to} here?`}
					commit="Use it here"
					commitProps={{ type: 'button', onClick: () => yes('takeover') }}
					cancel="Cancel"
					cancelProps={{ type: 'button', onClick: no }}
					onDismiss={no}
				>
					<p>
						This link belongs to {question.holder}, which has ended. It becomes this campaign’s
						link, and {question.holder} is left with no link.
					</p>
				</Modal>
			) : null}
		</SectionCard>
	);
}

/**
 * a photo slot's upload: the photo it holds now, whether one is on its way — resizing, from a pick
 * or a drop, then uploading — and why one was not. only the latest pick or drop is reported.
 */
function usePhotoSlot(seeded: PlacedPhoto | null, seedKey: unknown) {
	const upload = useFetcher<UploadAnswer>();
	const [photo, setPhoto] = useSeeded<PlacedPhoto | null>(seedKey, () => seeded);
	const [refused, setRefused] = usePhotoRefusal(MEDIA, EDIT_BOXES.heroImageId);
	const [resizing, setResizing] = useState(false);
	const latest = useRef<File | null>(null);
	const [landed, setLanded] = useState(upload.data);
	if (upload.data !== landed) {
		setLanded(upload.data);
		if (upload.data !== undefined && 'error' in upload.data) {
			setRefused(
				upload.data.reason === 'failed'
					? 'The photo didn’t upload. Choose it again.'
					: upload.data.error
			);
		} else if (upload.data !== undefined) {
			setPhoto({ imageId: upload.data.id, src: imageSrc(upload.data.id) });
		}
	}
	const uploading = upload.state !== 'idle';
	const resized = (result: Resized) => {
		setResizing(false);
		if (!result.ok) {
			setRefused(replaceRefusal(result.reason));
			return;
		}
		setRefused(null);
		postPhoto(upload, result.blob);
	};
	return {
		photo,
		/** a photo is resizing or uploading, and the card waits on it. */
		busy: resizing || uploading,
		state: resizing
			? ('resizing' as const)
			: uploading
				? ('uploading' as const)
				: refused === null
					? undefined
					: { refused },
		/** a pick through Replace, which the control resizes and hands to `resized`. */
		picked: () => {
			latest.current = null;
			setRefused(null);
			setResizing(true);
		},
		resized,
		/** a file dropped on the slot, resized and posted as a picked one is. */
		dropped: async (file: File) => {
			latest.current = file;
			setRefused(null);
			setResizing(true);
			const result = await resizeImage(file);
			if (latest.current === file) resized(result);
		}
	};
}

type Slot = ReturnType<typeof usePhotoSlot>;

/** the banner’s drop area and photo control. */
function PhotoSlot({
	legend,
	hint,
	slot,
	frame,
	noun
}: {
	readonly legend: 'Banner';
	readonly hint: string;
	readonly slot: Slot;
	readonly frame: 'banner';
	readonly noun: 'photo';
}) {
	const hintId = useId();
	const [over, setOver] = useState(false);
	const drop = (event: DragEvent<HTMLFieldSetElement>) => {
		event.preventDefault();
		setOver(false);
		const file = event.dataTransfer.files[0];
		if (file !== undefined && !slot.busy) void slot.dropped(file);
	};
	return (
		<fieldset
			className={
				over && !slot.busy ? 'adm-fieldset adm-dropzone is-drop' : 'adm-fieldset adm-dropzone'
			}
			aria-describedby={hintId}
			onDragOver={(event) => {
				event.preventDefault();
				setOver(true);
			}}
			onDragLeave={() => setOver(false)}
			onDrop={drop}
		>
			<legend className="adm-fieldset__legend">{legend}</legend>
			<p className="adm-hint" id={hintId}>
				{hint}
			</p>
			<ReplacePhotoControl
				describe={false}
				noun={noun}
				frame={frame}
				imageSrc={slot.photo?.src}
				state={slot.state}
				onPicked={slot.picked}
				onResized={slot.resized}
			/>
		</fieldset>
	);
}

/** the story and its banner, uploaded as it is picked and applied when the card is saved. */
export const MediaCard = editableCard(MediaCardFields);

function MediaCardFields({ seed, version }: CardProps<CampaignMediaSeed>) {
	const answer = useScreenAnswer();
	const [form, fields] = useAdminForm(MEDIA, answer, { defaultValue: { ...seed.boxes } });
	const [story, setStory] = useSeeded<RichTextDocument>(seed.story, () => seed.story);
	const storyHintId = useId();
	const hero = usePhotoSlot(seed.hero, seed.hero);
	const heroId = hero.photo?.imageId ?? '';
	return (
		<SectionCard
			form={getFormProps(form)}
			title="Story"
			version={version}
			changed={
				heroId !== seed.boxes.hero_image_id ||
				storyKey(story) !== storyKey(seed.story) ||
				textsChanged(seed.boxes, form.value ?? {}, [EDIT_BOXES.shareMessage])
			}
			held={hero.busy}
		>
			<input type="hidden" name={fields.hero_image_id.name} value={heroId} />
			<PhotoSlot
				legend="Banner"
				hint="Works best about four times as wide as it is tall."
				slot={hero}
				frame="banner"
				noun="photo"
			/>
			<div className="adm-stack adm-stack--tight">
				<RichTextEditor
					id={fields.story.id}
					name={fields.story.name}
					label="Description"
					defaultValue={seed.story}
					onChange={setStory}
					describedBy={storyHintId}
					error={firstError(form.allErrors, fields.story.name)}
				/>
				<Counter id={storyHintId} count={plainText(story).length} max={STORY_MAX} />
			</div>
			<ShareMessage field={fields.share_message} value={form.value?.share_message} campaign />
		</SectionCard>
	);
}

/** the currency's symbol as an amount is written in it: `$` for USD. */
function symbolOf(currency: string): string {
	const parts = new Intl.NumberFormat('en-US', { style: 'currency', currency }).formatToParts(0);
	return parts.find((part) => part.type === 'currency')?.value ?? '';
}

type AmountRow = { readonly key: number; readonly amount: string; readonly label: string };

/** the rows as the save stores them: an amount once in minor units beside its label, blanks dropped. */
function rowsKey(rows: readonly AmountRow[], currency: string): string {
	return rows
		.filter((row) => row.amount.trim() !== '')
		.map(
			(row) =>
				`${readAmount(row.amount.trim(), currency).minor ?? row.amount.trim()}|${row.label.trim()}`
		)
		.join('\n');
}

const seededRows = (seed: CampaignGivingSeed): AmountRow[] =>
	seed.boxes.amount.map((amount, at) => ({
		key: at,
		amount,
		label: seed.boxes.amount_label[at] ?? ''
	}));

const GOAL_CHOICES = [
	{ value: 'none', label: 'No goal' },
	{ value: 'fixed', label: 'Fixed amount' }
] as const satisfies readonly { value: GoalMode; label: string }[];

export const GoalCard = editableCard(GoalCardFields);

function GoalCardFields({ seed, version }: CardProps<CampaignGoalSeed>) {
	const id = useId();
	const answer = useScreenAnswer();
	const [form, fields] = useAdminForm(GOAL, answer);
	const [mode, setMode] = useSeeded<GoalMode>(seed.boxes.goal_mode, () => seed.boxes.goal_mode);
	const [goal, setGoal] = useSeeded(seed.boxes.goal_amount, () => seed.boxes.goal_amount);
	const { currency } = seed;

	const goalMinor = (text: string) => readAmount(text.trim(), currency).minor ?? text.trim();
	const changed =
		mode !== seed.boxes.goal_mode ||
		(mode === 'fixed' && goalMinor(goal) !== goalMinor(seed.boxes.goal_amount));

	const errors = form.allErrors;
	return (
		<SectionCard
			form={getFormProps(form)}
			title="Goal"
			titleHidden
			version={version}
			changed={changed}
		>
			<ChoiceChips
				id={`${id}-mode`}
				name={fields.goal_mode.name}
				legend="Goal"
				error={firstError(errors, fields.goal_mode.name)}
				options={GOAL_CHOICES.map((choice) => ({
					...choice,
					checked: mode === choice.value,
					onChange: () => setMode(choice.value)
				}))}
			/>
			{mode === 'fixed' ? (
				<MoneyField
					id={fields.goal_amount.id}
					name={fields.goal_amount.name}
					label="How much do you want to raise?"
					currency={currency}
					affix={symbolOf(currency)}
					affixAt="start"
					value={goal}
					onValueChange={setGoal}
					error={firstError(errors, fields.goal_amount.name)}
				/>
			) : (
				// every box the card states arrives ($lib/server/conform.ts): no goal posts an empty one.
				<input type="hidden" name={fields.goal_amount.name} value="" />
			)}
		</SectionCard>
	);
}
/** amounts and labels post side by side, `amount[i]` beside `amount_label[i]`. */
export const GivingCard = editableCard(GivingCardFields);
function GivingCardFields({ seed, version }: CardProps<CampaignGivingSeed>) {
	const id = useId();
	const [form, fields] = useAdminForm(GIVING, useScreenAnswer(), {
		defaultValue: { min_minor: seed.boxes.min_minor, max_minor: seed.boxes.max_minor }
	});
	const { currency } = seed;
	const [rows, setRows] = useSeeded(seed.boxes, () => seededRows(seed));
	const [minted, setMinted] = useState(seed.boxes.amount.length);
	const full = rows.length >= CAMPAIGN_AMOUNTS_MAX;
	// a new campaign copies the Donation page's amounts, which may be more than a save here takes.
	const over = rows.filter((row) => row.amount.trim() !== '').length - CAMPAIGN_AMOUNTS_MAX;

	const edit = (key: number, patch: Partial<AmountRow>) =>
		setRows(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
	const errors = form.allErrors;

	const changed =
		rowsKey(rows, currency) !== rowsKey(seededRows(seed), currency) ||
		amountsChanged(
			seed.boxes,
			form.value ?? {},
			[EDIT_BOXES.minMinor, EDIT_BOXES.maxMinor],
			currency
		);
	return (
		<SectionCard form={getFormProps(form)} title="Gift amounts" version={version} changed={changed}>
			<fieldset className="adm-fieldset" aria-describedby={`${id}-amounts-hint`}>
				<legend className="adm-fieldset__legend">Suggested amounts</legend>
				<p className="adm-hint" id={`${id}-amounts-hint`}>
					Up to {CAMPAIGN_AMOUNTS_MAX}, in the order donors see them. Donors can still type their
					own.
				</p>
				{over > 0 ? (
					<Banner
						tone="attention"
						word={`Remove ${over} ${over === 1 ? 'amount' : 'amounts'} to save`}
					>
						A campaign suggests up to {CAMPAIGN_AMOUNTS_MAX} amounts.
					</Banner>
				) : null}
				{rows.length === 0 ? null : (
					<div className="adm-amounts">
						<div className="adm-amount adm-hint" aria-hidden="true">
							<span>Amount</span>
							<span>What it does (optional)</span>
						</div>
						{rows.map((row, at) => {
							const labelId = `${id}-label-${row.key}`;
							const amountError = firstError(errors, `${EDIT_BOXES.amount}[${at}]`);
							const labelError = firstError(errors, `${EDIT_BOXES.amountLabel}[${at}]`);
							return (
								<div className="adm-amount" key={row.key}>
									<MoneyField
										affix={symbolOf(currency)}
										affixAt="start"
										id={`${id}-amount-${row.key}`}
										name={`${EDIT_BOXES.amount}[${at}]`}
										aria-label={`Amount ${at + 1}`}
										currency={currency}
										value={row.amount}
										onValueChange={(amount) => edit(row.key, { amount })}
										error={amountError}
									/>
									<div className="adm-stack adm-stack--tight">
										<Field
											id={labelId}
											name={`${EDIT_BOXES.amountLabel}[${at}]`}
											aria-label={`Label for amount ${at + 1}`}
											value={row.label}
											aria-describedby={`${labelId}-count`}
											onChange={(event) => edit(row.key, { label: event.currentTarget.value })}
											error={labelError}
										/>
										<Counter
											id={`${labelId}-count`}
											count={row.label.trim().length}
											max={AMOUNT_LABEL_MAX}
										/>
									</div>
									<Button
										type="button"
										variant="quiet"
										size="sm"
										mark="x"
										aria-label={`Remove amount ${at + 1}`}
										onClick={() => setRows(rows.filter((each) => each.key !== row.key))}
									/>
								</div>
							);
						})}
					</div>
				)}
				{full ? null : (
					<div className="adm-actions">
						<Button
							type="button"
							variant="quiet"
							onClick={() => {
								setRows([...rows, { key: minted, amount: '', label: '' }]);
								setMinted(minted + 1);
							}}
						>
							Add an amount
						</Button>
					</div>
				)}
				{firstError(errors, EDIT_BOXES.amount) === undefined ? null : (
					<FieldMessage id={`${id}-amounts-err`}>
						{firstError(errors, EDIT_BOXES.amount)}
					</FieldMessage>
				)}
			</fieldset>
			<div className="adm-pair adm-pair--side">
				<MoneyField
					id={fields.min_minor.id}
					name={fields.min_minor.name}
					label="Smallest gift"
					currency={seed.currency}
					affix={symbolOf(seed.currency)}
					affixAt="start"
					defaultValue={seed.boxes.min_minor}
					error={firstError(form.allErrors, fields.min_minor.name)}
				/>
				<MoneyField
					id={fields.max_minor.id}
					name={fields.max_minor.name}
					label="Largest gift"
					currency={seed.currency}
					affix={symbolOf(seed.currency)}
					affixAt="start"
					defaultValue={seed.boxes.max_minor}
					error={firstError(form.allErrors, fields.max_minor.name)}
				/>
			</div>
		</SectionCard>
	);
}

/** today in the browser's zone, as `YYYY-MM-DD`. */
function today(): string {
	const now = new Date();
	const two = (n: number) => String(n).padStart(2, '0');
	return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

export const SettingsCard = editableCard(SettingsCardFields);
function SettingsCardFields({ seed, version }: CardProps<CampaignSettingsSeed>) {
	const answer = useScreenAnswer();
	const [form, fields] = useAdminForm(SETTINGS, answer, { defaultValue: { ...seed.boxes } });
	const held = form.value ?? {};
	const [givingChanged, setGivingChanged] = useState(false);
	const { offered, own } = seed.giving;
	const [monthly, setMonthly] = useState(
		(choiceOnForm(offered, own) ?? offered).some(({ frequencies }) =>
			frequencies.includes('monthly')
		)
	);
	// with no benefit, the checkbox stays where the whole site takes no monthly gift, and says why.
	const hideMonthly = seed.hasBenefit || (!monthly && seed.monthlyOff === null);
	const changed =
		givingChanged ||
		programChanged(seed.boxes, held) ||
		ticksChanged(
			seed.boxes,
			held,
			hideMonthly ? [EDIT_BOXES.dedicationOn] : [EDIT_BOXES.openOnMonthly, EDIT_BOXES.dedicationOn]
		);
	return (
		<SectionCard form={getFormProps(form)} title="Donation box" version={version} changed={changed}>
			<FormWaysToGive
				giving={seed.giving}
				givesBack={seed.hasBenefit}
				error={fields.ways_to_give.errors?.[0]}
				answer={resultFor(SETTINGS, answer)}
				onChanged={setGivingChanged}
				onMonthly={setMonthly}
				onAnswered={() => form.validate({ name: fields.ways_to_give.name })}
			/>
			<DonationBox fields={fields} seed={seed} hideMonthly={hideMonthly} />
		</SectionCard>
	);
}
export const BenefitCard = editableCard(BenefitCardFields);
function BenefitCardFields({
	seed,
	version,
	giving: { offered, own },
	deployer
}: CardProps<CampaignBenefitSeed> & {
	/** the campaign's ways to give as saved, which another card holds. */
	readonly giving: FormGiving;
	readonly deployer: boolean;
}) {
	const [form, fields] = useAdminForm(BENEFIT, useScreenAnswer(), {
		defaultValue: { ...seed.boxes }
	});
	const held = form.value ?? {};
	const changed =
		textsChanged(seed.boxes, held, [EDIT_BOXES.benefitDescription]) ||
		amountsChanged(seed.boxes, held, [EDIT_BOXES.benefitValue], seed.currency);
	const [amount, setAmount] = useSeeded(seed.boxes, () => seed.boxes.benefit_value_minor);
	const description = fields.benefit_description;
	const value = fields.benefit_value_minor;
	const blank = seed.boxes.benefit_description === '' && !held.benefit_description?.trim();
	const locked = blank && leavesNoGift(choiceOnForm(offered, own) ?? offered, true);
	return (
		<SectionCard
			form={getFormProps(form)}
			title="What the donor gets back"
			lock={locked ? benefitLock(offered, deployer) : undefined}
			version={version}
			changed={changed}
		>
			<Field
				name={description.name}
				id={description.id}
				label="Benefit"
				hint={BENEFIT_LIMITS}
				placeholder="For example, two gala tickets"
				defaultValue={seed.boxes.benefit_description}
				onChange={(event) => {
					if (!event.currentTarget.value.trim()) setAmount('');
				}}
				error={description.errors?.[0]}
			/>
			{held.benefit_description?.trim() ? (
				<MoneyField
					id={value.id}
					name={value.name}
					label="Fair market value"
					hint="The receipt takes this off what the donor can deduct."
					currency={seed.currency}
					affix={symbolOf(seed.currency)}
					affixAt="start"
					value={amount}
					onValueChange={setAmount}
					error={value.errors?.[0]}
				/>
			) : (
				<input type="hidden" name={value.name} value="" />
			)}
		</SectionCard>
	);
}
export const EndDateCard = editableCard(EndDateCardFields);
function EndDateCardFields({
	seed,
	version,
	ended,
	children
}: CardProps<CampaignEndSeed> & { ended: boolean; children: ReactNode }) {
	const answer = useScreenAnswer();
	const [form, fields] = useAdminForm(END, answer, { defaultValue: { ...seed.boxes } });
	// Ending today can leave the saved day unchanged. Drop any date still being typed.
	useEffect(() => {
		if (answer?.finished === 'page-end') document.forms.namedItem(form.id)?.reset();
	}, [answer, form.id]);
	// set after hydration: the server does not know the browser's today.
	const [earliest, setEarliest] = useState<string | undefined>(undefined);
	useEffect(() => setEarliest(today()), []);

	const changed = textsChanged(seed.boxes, form.value ?? {}, [EDIT_BOXES.endDate]);
	return (
		<SectionCard
			form={getFormProps(form)}
			title="End date"
			titleHidden
			version={version}
			changed={changed}
			beforeSubmit={(element) => {
				const zone = element.elements.namedItem(EDIT_BOXES.timeZone);
				if (zone instanceof HTMLInputElement) {
					zone.value = Intl.DateTimeFormat().resolvedOptions().timeZone;
				}
			}}
		>
			<DateField
				key={String(ended)}
				id={fields.end_date.id}
				name={fields.end_date.name}
				label="End date"
				hint={
					ended
						? 'The campaign ended on this day. Pick a later day or clear it to reopen.'
						: 'The campaign ends at the end of this day, your time. Leave it empty to run until you end it.'
				}
				defaultValue={seed.boxes.end_date}
				min={earliest}
				error={
					firstError(form.allErrors, fields.end_date.name) ??
					firstError(form.allErrors, fields.time_zone.name)
				}
			/>
			<input type="hidden" name={fields.time_zone.name} defaultValue="" />
			{children}
		</SectionCard>
	);
}
