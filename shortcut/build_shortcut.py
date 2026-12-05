"""Builds the unsigned "Big OH Health" iPhone Shortcut (plist).

The Shortcut reads resting heart rate and today's steps from Apple Health
(where Garmin Connect syncs) and copies one line for the Big OH app:
    BIGOH date=2026-12-05 rhr=58 steps=8432

Action/parameter shapes follow the MIT-licensed shortcuts-playground notes
(github.com/viticci/shortcuts-playground-plugin, HEALTHKIT.md).
Sign on a Mac before importing:  shortcuts sign --mode anyone -i in -o out
Usage: python3 build_shortcut.py OUTPUT_DIR
"""
import plistlib
import sys
import uuid

outdir = sys.argv[1] if len(sys.argv) > 1 else '.'


def new_uuid():
    return str(uuid.uuid4()).upper()


def type_row(label):
    # 'Unit': 4 matches shapes exported from real iPhones (v2 without it fell back to Steps for RHR).
    return {'Bounded': True, 'Operator': 4, 'Property': 'Type', 'Removable': False,
            'Values': {'Enumeration': {'Value': label, 'WFSerializationType': 'WFStringSubstitutableState'}, 'Unit': 4}}


LAST_3_DAYS = {'Bounded': True, 'Operator': 1001, 'Property': 'Start Date', 'Removable': True,
               'Values': {'Number': '3', 'Unit': 16}}


# NOTE (tested on Otis's iPhone 2026-12-05): Operator 1002 + Number 7/Unit 16 imports as
# "is in the last 7 days", not "is today", and WFHKSampleFilteringGroupBy did not import
# (showed Group by None). Fix those two by hand in the Shortcuts editor until confirmed.
TODAY_ROW = {'Bounded': True, 'Operator': 1002, 'Property': 'Start Date', 'Removable': True, 'Values': {}}


def content_filter(rows):
    return {'Value': {'WFActionParameterFilterPrefix': 1, 'WFContentPredicateBoundedDate': False,
                      'WFActionParameterFilterTemplates': rows},
            'WFSerializationType': 'WFContentPredicateTableTemplate'}


def output_ref(name, uid):
    return {'OutputName': name, 'OutputUUID': uid, 'Type': 'ActionOutput'}


def attachment(ref):
    return {'Value': ref, 'WFSerializationType': 'WFTextTokenAttachment'}


def action(ident, params):
    return {'WFWorkflowActionIdentifier': ident, 'WFWorkflowActionParameters': params}


def token_string(parts):
    text, atts = '', {}
    for p in parts:
        if isinstance(p, str):
            text += p
        else:
            pos = len(text.encode('utf-16-le')) // 2
            atts['{%d, 1}' % pos] = p
            text += '￼'
    return {'Value': {'string': text, 'attachmentsByRange': atts}, 'WFSerializationType': 'WFTextTokenString'}


u_rhr, u_rhr_val, u_rhr_type, u_steps, u_steps_val, u_steps_sum, u_steps_n, u_date, u_text = (new_uuid() for _ in range(9))

# v2 (2026-12-05): v1 copied 0s on Otis's iPhone. v2 uses the common community pattern
# (Find -> Get Details Value -> Calculate Statistics Sum, no Group By) and adds a
# debug tail after "||" so a failed run shows what Health returned.
actions = [
    action('is.workflow.actions.comment', {
        'WFCommentActionText': "Big OH Tracker v3: copies resting heart rate and today's steps from Apple Health "
                               "(Garmin Connect syncs there). Then open Big OH > Body > Get today's Garmin / Health data."}),
    action('is.workflow.actions.filter.health.quantity', {
        'UUID': u_rhr, 'WFContentItemFilter': content_filter([type_row('Resting Heart Rate'), LAST_3_DAYS]),
        'WFContentItemSortProperty': 'Start Date', 'WFContentItemSortOrder': 'Latest First',
        'WFContentItemLimitEnabled': True, 'WFContentItemLimitNumber': 1}),
    action('is.workflow.actions.properties.health.quantity', {
        'UUID': u_rhr_val, 'WFContentItemPropertyName': 'Value', 'WFInput': attachment(output_ref('Health Samples', u_rhr))}),
    action('is.workflow.actions.properties.health.quantity', {
        'UUID': u_rhr_type, 'WFContentItemPropertyName': 'Type', 'WFInput': attachment(output_ref('Health Samples', u_rhr))}),
    action('is.workflow.actions.filter.health.quantity', {
        'UUID': u_steps, 'WFContentItemFilter': content_filter([type_row('Steps'), TODAY_ROW])}),
    action('is.workflow.actions.properties.health.quantity', {
        'UUID': u_steps_val, 'WFContentItemPropertyName': 'Value', 'WFInput': attachment(output_ref('Health Samples', u_steps))}),
    action('is.workflow.actions.statistics', {
        'UUID': u_steps_sum, 'WFStatisticsOperation': 'Sum', 'Input': attachment(output_ref('Value', u_steps_val))}),
    action('is.workflow.actions.count', {
        'UUID': u_steps_n, 'WFCountType': 'Items', 'Input': attachment(output_ref('Health Samples', u_steps))}),
    action('is.workflow.actions.format.date', {
        'UUID': u_date, 'WFDateFormatStyle': 'Custom', 'WFDateFormat': 'yyyy-MM-dd',
        'WFDate': token_string([{'Type': 'CurrentDate'}])}),
    action('is.workflow.actions.gettext', {
        'UUID': u_text, 'WFTextActionText': token_string([
            'BIGOH date=', output_ref('Formatted Date', u_date),
            ' rhr=', output_ref('Value', u_rhr_val),
            ' steps=', output_ref('Statistics', u_steps_sum),
            ' || check: stepsamples ', output_ref('Count', u_steps_n),
            ' / rhrtype ', output_ref('Type', u_rhr_type),
            ' / heart ', output_ref('Health Samples', u_rhr)])}),
    action('is.workflow.actions.setclipboard', {'UUID': new_uuid(), 'WFInput': attachment(output_ref('Text', u_text))}),
    action('is.workflow.actions.notification', {
        'UUID': new_uuid(), 'WFNotificationActionTitle': 'Big OH',
        'WFNotificationActionBody': token_string([output_ref('Text', u_text)]),
        'WFNotificationActionSound': False}),
]

workflow = {
    'WFWorkflowActions': actions,
    'WFWorkflowClientVersion': '2700.0.4', 'WFWorkflowClientRelease': '26A0000a',
    'WFWorkflowMinimumClientVersion': 900, 'WFWorkflowMinimumClientVersionString': '900',
    'WFWorkflowIcon': {'WFWorkflowIconGlyphNumber': 61440, 'WFWorkflowIconStartColor': 4292093695},
    'WFWorkflowName': 'Big OH Health 3', 'WFWorkflowHasOutputFallback': False, 'WFWorkflowImportQuestions': [],
    'WFWorkflowInputContentItemClasses': [], 'WFWorkflowOutputContentItemClasses': [], 'WFWorkflowTypes': [],
}

with open(outdir + '/Big OH Health 3.xml', 'wb') as f:
    plistlib.dump(workflow, f, fmt=plistlib.FMT_XML)
with open(outdir + '/Big OH Health 3-unsigned.shortcut', 'wb') as f:
    plistlib.dump(workflow, f, fmt=plistlib.FMT_BINARY)
print('built', outdir)
