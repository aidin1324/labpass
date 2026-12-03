INSERT INTO resources (code, name, kind, room) VALUES
    ('LAB-01', 'Electronics lab', 'lab', 'Room 310'),
    ('LAB-02', 'Media studio', 'lab', 'Room 214');

INSERT INTO resources (code, name, kind, lab_id)
SELECT d.code, d.name, 'device', r.id
FROM (VALUES
    ('EE-401', 'Digital oscilloscope', 'LAB-01'),
    ('EE-402', 'Bench multimeter', 'LAB-01'),
    ('AV-211', 'Mirrorless camera', 'LAB-02'),
    ('AV-212', 'Field recorder', 'LAB-02')
) AS d(code, name, lab)
JOIN resources r ON r.code = d.lab;
