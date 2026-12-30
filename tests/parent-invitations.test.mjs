import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = process.cwd();
const htmlPath = path.join(root, 'html', 'parent-invitations.html');
const cssPath = path.join(root, 'css', 'parent-invitations.css');
const jsPath = path.join(root, 'js', 'parent-invitations.js');

const html = fs.readFileSync(htmlPath, 'utf8');
const css = fs.readFileSync(cssPath, 'utf8');
const js = fs.readFileSync(jsPath, 'utf8');

function extractPureParentInvitationHelpers() {
    const startIdx = js.indexOf('function formatParentRoleLabel(');
    const endIdx = js.indexOf('async function resolveParentInvitationsAuth(');
    assert.notEqual(startIdx, -1, 'Expected formatParentRoleLabel in js/parent-invitations.js');
    assert.notEqual(endIdx, -1, 'Expected resolveParentInvitationsAuth in js/parent-invitations.js');
    const slice = js.slice(startIdx, endIdx);
    const context = {
        Set,
        Map,
        Math,
        Array,
        Object,
        String,
        Boolean
    };
    vm.createContext(context);
    vm.runInContext(
        `${slice}\nthis.__helpers = { formatParentRoleLabel, summarizeParentInvitationCoverage, filterParentInviteStudents, matchesParentLinkSearch, matchesOfflineContactSearch };`,
        context
    );
    return context.__helpers;
}

test('parent-invitations.html renders modern workspace shell, required IDs, assets, and safe attributes', () => {
    assert.match(html, /<body\s+class="parent-portal parent-invitation-page"/i);

    const requiredAssets = [
        '/css/parent-invitations.css',
        '/css/parent-portal.css',
        '/css/utils.css',
        '/js/supabase.js',
        '/js/utils.js',
        '/js/parent-invitations.js',
        '/js/app-icons.js'
    ];
    for (const asset of requiredAssets) {
        assert.equal(html.includes(asset), true, `Missing asset reference: ${asset}`);
    }

    assert.match(html, /https:\/\/fonts\.googleapis\.com\/css2\?/);

    const requiredIds = [
        'piRoleChip',
        'piTotalFamiliesChip',
        'refreshParentInvitationsBtn',
        'parentAccessAlert',
        'piKpiLinked',
        'piKpiLinkedSub',
        'piKpiOffline',
        'piKpiOfflineSub',
        'piKpiCovered',
        'piKpiCoveredSub',
        'piKpiMissingCard',
        'piKpiMissing',
        'piKpiMissingSub',
        'piCoveragePill',
        'piRelationshipFilter',
        'piDirectoryColumns',
        'piLinkedSection',
        'piLinkedCountBadge',
        'parentLinkSearch',
        'parentLinksList',
        'nextParentLinksPage',
        'piOfflineSection',
        'piOfflineCountBadge',
        'offlineParentSearch',
        'offlineParentsList',
        'nextOfflineParentsPage',
        'parentInviteDialog',
        'parentInviteDialogTitle',
        'parentInviteForm',
        'parentStudentSearch',
        'parentStudentCountBadge',
        'inviteUncoveredOnly',
        'parentStudentSelect',
        'parentFullName',
        'parentEmail',
        'parentPhone',
        'parentRelationship',
        'parentInviteMessage',
        'sendParentInvite',
        'offlineParentDialog',
        'offlineParentTitle',
        'offlineParentForm',
        'offlineParentStudentSearch',
        'offlineStudentCountBadge',
        'offlineUncoveredOnly',
        'offlineParentStudentSelect',
        'offlineParentName',
        'offlineParentPhone',
        'offlineParentRelationship',
        'offlineParentAddress',
        'offlineParentNotes',
        'offlineParentMessage',
        'saveOfflineParentBtn',
        'parentUnlinkDialog',
        'parentUnlinkTitle',
        'parentUnlinkMessage',
        'parentUnlinkCancelBtn',
        'parentUnlinkConfirmBtn',
        'toastContainer'
    ];
    for (const id of requiredIds) {
        assert.equal(html.includes(`id="${id}"`), true, `Missing DOM id="${id}"`);
    }

    assert.match(
        html,
        /<button[^>]*id="refreshParentInvitationsBtn"[^>]*class="[^"]*\bpage-refresh-button\b[^"]*"[^>]*>[\s\S]*?<i\s+class="fa-solid fa-rotate"\s+aria-hidden="true"><\/i>[\s\S]*?<\/button>/
    );
    assert.match(html, /data-pi-view="all"/);
    assert.match(html, /data-pi-view="linked"/);
    assert.match(html, /data-pi-view="offline"/);

    // Relationship options in online invite form match invite-parent Edge Function enum
    assert.match(html, /<option value="Parent">Parent<\/option>/);
    assert.match(html, /<option value="Guardian">Guardian<\/option>/);
    assert.match(html, /<option value="Other">Other<\/option>/);

    // Icon integrity and CSP safety
    const noAutoIconButtons = [
        'nextParentLinksPage',
        'nextOfflineParentsPage',
        'parentUnlinkCancelBtn',
        'parentUnlinkConfirmBtn'
    ];
    for (const btnId of noAutoIconButtons) {
        assert.match(
            html,
            new RegExp(`id="${btnId}"[^>]*data-no-auto-icon="true"|data-no-auto-icon="true"[^>]*id="${btnId}"`),
            `Expected data-no-auto-icon="true" on #${btnId}`
        );
    }
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, 'Unexpected inline script');
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'Unexpected inline event handler');
    assert.doesNotMatch(html, /href\s*=\s*["']\s*javascript:/i, 'Unexpected javascript: URI');
});

test('css/parent-invitations.css defines modern workspace styling tokens and layout classes', () => {
    const requiredSelectors = [
        'body.parent-invitation-page',
        '.pi-topbar',
        '.pi-kpis',
        '.pi-toolbar',
        '.pi-directory-card',
        '.pi-rel-pill'
    ];
    for (const selector of requiredSelectors) {
        assert.equal(css.includes(selector), true, `Missing CSS selector: ${selector}`);
    }
    assert.match(css, /\.pi-directory-card\[hidden\][\s\S]*display:\s*none\s*!important/);
});

test('js/parent-invitations.js enforces security hygiene and required backend integrations', () => {
    assert.equal(js.includes('.catch('), false, 'Should avoid raw .catch( chaining');
    assert.equal(js.includes('window.confirm'), false, 'Should use styled #parentUnlinkDialog instead of window.confirm');
    assert.doesNotMatch(js, /\son[a-z]+\s*=/i, 'Should not emit inline HTML event handlers');

    assert.equal(js.includes('window.getAuthContext'), true);
    assert.equal(js.includes('manage-parent-links'), true);
    assert.equal(js.includes('invite-parent'), true);
    assert.equal(js.includes('parent_contacts'), true);
    assert.equal(js.includes('showModal'), true);
});

test('js/parent-invitations.js pure helper functions summarize coverage and filter records accurately', () => {
    const {
        formatParentRoleLabel,
        summarizeParentInvitationCoverage,
        filterParentInviteStudents,
        matchesParentLinkSearch,
        matchesOfflineContactSearch
    } = extractPureParentInvitationHelpers();

    assert.equal(formatParentRoleLabel('admin').toLowerCase().includes('admin'), true);
    assert.equal(formatParentRoleLabel('accountant').toLowerCase().includes('accountant'), true);
    assert.equal(typeof formatParentRoleLabel('custom_staff'), 'string');

    const students = [
        { id: 'stu-1', student_id: 'ST-001', profiles: { full_name: 'Alice Johnson' }, class_name: 'Grade 10' },
        { id: 'stu-2', student_id: 'ST-002', profiles: { full_name: 'Bob Kamara' }, class_name: 'Grade 11' },
        { id: 'stu-3', student_id: 'ST-003', profiles: { full_name: 'Clara Doe' }, class_name: 'Grade 12' }
    ];
    const linksWithoutStudentUuid = [
        {
            id: 'lnk-1',
            student_code: 'ST-001',
            student_name: 'Alice Johnson',
            parent_name: 'Martha Johnson',
            parent_email: 'MARTHA@example.com',
            relationship: 'Parent',
            status: 'active'
        },
        {
            id: 'lnk-2',
            student_code: 'ST-002',
            student_name: 'Bob Kamara',
            parent_name: 'Martha Johnson',
            parent_email: 'martha@example.com',
            relationship: 'Guardian',
            status: 'active'
        }
    ];
    const links = linksWithoutStudentUuid;
    const contacts = [
        {
            id: 'off-1',
            student_id: 'stu-1',
            full_name: 'Grace Johnson',
            phone: '0770001122',
            relationship: 'Aunt'
        }
    ];

    // stu-1 has both a portal link and an offline contact, so it should count only once toward coverage (stu-1, stu-2 covered; stu-3 uncovered)
    const summary = summarizeParentInvitationCoverage(students, links, contacts);
    assert.equal(summary.totalStudents, 3);
    assert.equal(summary.linkedCount, 2);
    assert.equal(summary.uniqueLinkedParents, 1);
    assert.equal(summary.offlineCount, 1);
    assert.equal(summary.coveredStudentsCount, 2);
    assert.equal(summary.missingStudentsCount, 1);
    assert.equal(summary.coveragePercent, 67);
    assert.equal(summary.coveredStudentIds.has('stu-1'), true);
    assert.equal(summary.coveredStudentIds.has('stu-2'), true);
    assert.equal(summary.coveredStudentIds.has('stu-3'), false);

    // Filter students with query & uncoveredOnly option
    assert.deepEqual(
        filterParentInviteStudents(students, 'ST-002').map((s) => s.id),
        ['stu-2']
    );
    assert.deepEqual(
        filterParentInviteStudents(students, '', {
            uncoveredOnly: true,
            coveredStudentIds: summary.coveredStudentIds
        }).map((s) => s.id),
        ['stu-3']
    );

    // Search + relationship filters on links & offline contacts
    assert.equal(matchesParentLinkSearch(links[0], 'martha', 'Parent'), true);
    assert.equal(matchesParentLinkSearch(links[0], 'martha', 'Guardian'), false);
    assert.equal(matchesParentLinkSearch(links[1], 'ST-002', 'Guardian'), true);

    const studentById = new Map(students.map((s) => [s.id, s]));
    assert.equal(matchesOfflineContactSearch(contacts[0], studentById, 'alice', ''), true);
    assert.equal(matchesOfflineContactSearch(contacts[0], studentById, '077000', 'Aunt'), true);
    assert.equal(matchesOfflineContactSearch(contacts[0], studentById, '077000', 'Father'), false);
});
