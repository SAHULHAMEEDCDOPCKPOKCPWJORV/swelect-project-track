-- Staging test data shaped like production (volumes, links, arrays, JSON, quotes, Unicode, password-like hashes). Not real data.
insert into swelect_projects (id,name,capacity_mw,project_code,planned_start_date,planned_end_date,description)
select 'PRJ-T'||g, 'Staging project '||g||' – Sirungattur ''A''', 1.5+g, 'S001PR'||lpad(g::text,4,'0'), '2026-06-01','2027-03-31', E'Line1\nLine2 "quoted" ₹ ✓' from generate_series(1,7) g;
insert into swelect_activities (id,project_id,s_no,activity_id,activity_name,section,department,planned_duration,planned_start_date,planned_end_date,progress_percent,weightage,actual_start_date,actual_end_date,remarks)
select 'A-'||p||'-'||s, 'PRJ-T'||p, s, 'CUS-'||s, 'Activity '||s||' (DC cabling, 33 kV)', case when s<40 then '1. ENGINEERING' else '7. CONSTRUCTION' end, 'SITE', 10+s%7, '2026-06-'||lpad((1+s%28)::text,2,'0'), '2026-07-'||lpad((1+s%28)::text,2,'0'), (s*7)%101, 100.0/135, case when s%3=0 then '2026-06-05' end, case when s%9=0 then '2026-07-02' end, case when s%5=0 then 'it''s ok' else '' end
from generate_series(1,7) p, generate_series(1,135) s;
insert into swelect_audit_logs (id,project_id,project_name,user_email,action,old_value,new_value,"timestamp")
select 'AU-'||g, 'PRJ-T'||(1+g%7), 'Staging', 'plan@example.test', 'PROGRESS_UPDATED', (g%100)::text, ((g+1)%100)::text, now() - (g||' minutes')::interval from generate_series(1,8746) g;
insert into swelect_contract_packages (id,project_id,sort,name,contractor,activity_ids,weights,contract_value) select 'PK-'||g,'PRJ-T'||(1+g%7),g,'Package '||g,'Contractor '||g, jsonb_build_array('A-1-1','A-1-2'), '{"A-1-1":0.5}', 1234567.89 from generate_series(1,26) g;
insert into swelect_contract_payments (id,package_id,project_id,paid_on,amount) select 'PY-'||g,'PK-'||g,'PRJ-T'||(1+g%7),'2026-11-0'||(1+g%9),5000.5 from generate_series(1,20) g;
insert into swelect_contract_po_lines (id,project_id,vendor,po_no,po_value,invoice_value,payment_value,source) select 'PO-'||g,'PRJ-T'||(1+g%7),'Vendor '||g,'PO/'||g,100000,50000,25000,case when g%4=0 then 'manual' else 'report' end from generate_series(1,24) g;
insert into swelect_manpower_daily (project_id,activity_id,work_date,planned,actual,remarks) select 'PRJ-T'||(1+g%7),'CUS-'||(1+g%20),date '2026-11-01'+(g/7),10,g%15,'' from generate_series(1,187) g;
insert into swelect_manpower_activity (project_id,activity_id,site_incharge,planned_manpower) select 'PRJ-T1','CUS-'||g,'Ravi',12 from generate_series(1,15) g;
insert into swelect_site_incharges (project_id,name,phone) values ('PRJ-T1','Ravi','+91 90000 00000'),('PRJ-T2','Kumar',null);
insert into swelect_holidays (date,name) select '2026-'||lpad(m::text,2,'0')||'-15','Holiday '||m from generate_series(1,12) m;
insert into swelect_company_holidays (date,name,status) select date '2026-01-01'+g*7,'Company day '||g,'approved' from generate_series(1,45) g;
insert into swelect_news (id,url,title,companies,published_at) select 'N-'||g,'https://example.test/'||g,'Solar news '||g,array['SWELECT','Other "co"'],now()-(g||' hours')::interval from generate_series(1,660) g;
insert into swelect_reports (id,kind,day,data) select 'R-'||g,'daily',date '2026-11-01'+g,jsonb_build_object('projects',7,'nested',jsonb_build_object('a',array[1,2])) from generate_series(1,44) g;
insert into swelect_leads (id,name,email,external_id) select 'L-'||g,'Lead '||g,'l'||g||'@example.test','EXT-'||g from generate_series(1,12) g;
insert into swelect_lead_events (id,lead_id,kind,text) select 'LE-'||g,'L-'||(1+g%12),'note','called' from generate_series(1,30) g;
insert into swelect_social_accounts (id,platform,handle) values ('SA-1','linkedin','swelect');
insert into swelect_social_posts (id,account_id,text) select 'SP-'||g,'SA-1','post '||g from generate_series(1,5) g;
insert into swelect_social_snapshots (account_id,day,followers) select 'SA-1',date '2026-11-01'+g,1000+g from generate_series(1,10) g;
insert into swelect_reviews (id,platform,text) values ('RV-1','google','Great ★★★★★');
insert into swelect_users (id,email,department,role,name,password_hash) values ('U1','admin@example.test','PLAN','Admin','Admin','$2b$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ0123'),('U2','plan@example.test','PLAN','Admin','Planning','$2b$10$zyxwvutsrqponmlkjihgfeZYXWVUTSRQPONMLKJIHGFEDCBA9876'),('U3','site@example.test','SITE','Viewer','Site',null);
insert into swelect_settings (key,value) values ('project.passwords','{"PRJ-T1":{"hash":"$2b$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ0123","at":"2026-12-01","by":"plan@example.test"}}'),('project.groups','{"g1":["PRJ-T1","PRJ-T2"]}'),('contracts.poLinks.PRJ-T1','{"PO/1":{"activityIds":["A-1-1"],"manualPct":null}}'),('access.users','{"U3":{"modules":["manpower"]}}'),('manpower.sections','{"x":1}');
insert into swelect_rate_limits (key,hits) values ('login-ip:1.2.3.4',3);
insert into swelect_backups (id,kind,created_by,size_bytes,summary,data) values ('BK-OLD-1','auto','system',100,'{"projects":[]}','{"app":"SWELECT Project Control","version":1,"projects":[]}');
insert into swelect_duration_backup_20261202 select id,project_id,s_no,activity_id,planned_duration,actual_duration,now() from swelect_activities limit 335;
insert into swelect_activities_bak_20261210 select id, project_id, s_no, activity_id, activity_name, section, department, planned_duration, planned_start_date, planned_end_date, actual_duration, actual_start_date, actual_end_date, progress_percent, weightage, is_milestone, delay_days, delay_label, status, updated_at, updated_by, baseline_start_date, baseline_end_date, remarks, incharge, delay_reason, incharge_perf from swelect_activities where project_id='PRJ-T1' limit 18;
insert into swelect_activities_bak_20261204_add select id, project_id, s_no, activity_id, activity_name, section, department, planned_duration, planned_start_date, planned_end_date, actual_duration, actual_start_date, actual_end_date, progress_percent, weightage, is_milestone, delay_days, delay_label, status, updated_at, updated_by, baseline_start_date, baseline_end_date, remarks, incharge, delay_reason, incharge_perf from swelect_activities where project_id='PRJ-T2' limit 170;
insert into swelect_manpower_daily_bak_20261210 select * from swelect_manpower_daily limit 10;
insert into swelect_users_deleted_20261202 (id,email,department,role,name,password_hash) values ('UX','old@example.test','PLAN','Viewer','Old','$2b$10$oldoldoldoldoldoldoldoOLDOLDOLDOLDOLDOLDOLDOLDOLDOLD12');

-- monitoring tables (2026-12-19): rows that point at users and history entries, so backup/restore covers their foreign keys
insert into swelect_notifications (recipient_user_id, recipient_email, actor_user_id, actor_email, actor_role, audit_log_id, project_id, notification_type, title, message, metadata)
select 'U2', 'plan@swelectes.com', 'U3', 'site@example.test', 'Viewer', 'AU-'||g, 'PRJ-T'||(1+g%7), 'progress', 'Progress Updated', 'SWELECT ALERT '||g, jsonb_build_object('action','PROGRESS_UPDATED','changes',jsonb_build_array(jsonb_build_object('field','progressPercent','old',g::text,'new',(g+1)::text)))
from generate_series(1,40) g;
insert into swelect_notification_prefs (user_id, login_notifications, browser_notifications_enabled) values ('U2', false, true);
insert into swelect_push_subscriptions (user_id, endpoint, p256dh, auth, device) values ('U2', 'https://push.example.test/abc', 'BPkey', 'authkey', 'Test phone');
insert into swelect_presence (user_id, email, last_seen_at, device) values ('U3', 'site@example.test', now(), 'Windows PC, Chrome');
