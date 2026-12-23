"""Run in the UE Python commandlet against the saved level, without source downloads."""
import unreal as u
L=u.get_editor_subsystem(u.LevelEditorSubsystem)
A=u.get_editor_subsystem(u.EditorActorSubsystem)
assert L.load_level('/Game/Maps/LinxunValley')
scene={a.get_actor_label():a for a in A.get_all_level_actors()}
groups={label:a for label,a in scene.items() if label.startswith('Habitat_')}
assert len(groups)==20
count=groves=0
for label,a in groups.items():
    c=a.get_component_by_class(u.HierarchicalInstancedStaticMeshComponent)
    assert c.static_mesh and c.get_instance_count()>0 and c.get_material(0),label
    assert a.root_component.mobility==c.mobility==u.ComponentMobility.STATIC
    count+=c.get_instance_count()
    if label.startswith('Habitat_Conifer'):
        groves+=c.get_instance_count()
        assert c.get_editor_property('instance_end_cull_distance')==0
        mesh=c.static_mesh
        assert mesh.get_num_lods()==4 and mesh.get_material(1).get_name().endswith('Crown')
        tris=[mesh.get_num_triangles(i) for i in range(4)]
        assert tris[0]>tris[1]>tris[2]>tris[3]==16,(label,tris)
        assert all(mesh.get_num_sections(i)==2 for i in range(4)),label
        print('LINXUN LOD',label,tris)
assert count==318506 and groves==273164,(count,groves)
for prefix,n in [('Ridgeline',4),('AlpineWater',6)]:
    for i in range(n):
        mesh=scene['Vista_'+prefix+str(i)].static_mesh_component
        assert mesh.static_mesh and mesh.get_material(0)
for label in ['Vista_YardEquipment','Vista_ApronFurniture']:
    assert scene[label].static_mesh_component.static_mesh
for i in range(1,27):
    craft=scene['UAV-%02d'%i]
    for j in range(4):
        disc=scene['Vista_Sweep_UAV-%02d_Rotor%d'%(i,j)]
        assert disc.get_attach_parent_actor()==craft
        pos=disc.root_component.get_editor_property('relative_location')
        assert abs(abs(pos.x)-129)<.1 and abs(abs(pos.y)-155)<.1 and abs(pos.z-38.6)<.1,pos
for i in range(1,6):assert scene['UGV-%02d'%i]
print('LINXUN validated',len(groups),'groups',count,'instances',groves,'persistent trees and 104 rotor discs')
